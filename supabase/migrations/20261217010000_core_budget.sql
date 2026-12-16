-- Wave S2, «Лимиты и место» (00-security.md C-11, C-12, C-35, C-39; plan.md S2).
--
-- core_budget holds one row per pool and UTC day. Before every call that spends a source credit or stores a row, the
-- server takes units with reserve_budget: the guest pool for visitors, the owner pool for the workspace. A guest
-- network also has its own row for the day, keyed by a salted hash (src/shared/budget/budget.ts); the daily job removes
-- those rows after two days. The 'tron' row is the queue of TronGrid requests shared by every instance.
--
-- Emergency stop without a deploy (C-35): cap 0. A pool's cap carries over to the next day, so it holds until changed:
--   insert into public.core_budget (pool, day, cap) values ('guest', (now() at time zone 'utc')::date, 0)
--     on conflict (pool, day, subject) do update set cap = excluded.cap;
-- The same statement with 2000 restores the default.
--
-- Space (section 8): core_space() measures the parts, and core_space_ok() refuses a write that does not fit. The
-- case trigger of 20261216120100 gains the 400 MB mark and the part of cases (WC413), and at most 20 MiB of new
-- versions a day (WC414). No function here is SECURITY DEFINER, and the browser roles get nothing.
begin;

create table public.core_budget (
  -- 'guest' and 'owner': daily pools. 'tron': the queue of TronGrid requests.
  pool text not null check (pool in ('guest', 'owner', 'tron')),
  -- The UTC day.
  day date not null,
  -- '' for the pool row; a guest network's salted SHA-256 for its own count of the day.
  subject text not null default '',
  -- Units a day on pool rows; 0 stops the pool.
  cap integer check (cap >= 0),
  -- Units taken; requests started on the 'tron' row.
  used integer not null default 0 check (used >= 0),
  -- 'tron': no request starts before this.
  next_at timestamptz,
  -- 'tron': TronGrid suspended the site until then.
  held_until timestamptz,
  primary key (pool, day, subject),
  constraint core_budget_subject_check check (subject = '' or (pool = 'guest' and subject ~ '^[0-9a-f]{64}$'))
);
alter table public.core_budget enable row level security;
revoke all on public.core_budget from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.core_budget to service_role;

-- Takes p_cost units of today's pool. Answers 'ok', or why not: 'pool' (the shared pool of the day is used up, or its
-- cap is 0) or 'subject' (this guest network's own 200 units of the day). A refusal writes nothing (C-11 steps 1-2).
-- Only the first 5,000 guest networks of a day get a row; after that only the pool counts them (step 5).
create function public.reserve_budget(p_pool text, p_cost integer, p_subject text default '')
returns text language plpgsql security invoker set search_path = '' as $$
declare
  today date;
  pool_cap integer;
  pool_used integer;
  network_used integer;
  networks integer;
begin
  if p_pool is null or p_pool not in ('guest', 'owner') or p_cost is null or p_cost < 1 or p_cost > 100
    or (p_pool = 'guest' and coalesce(p_subject, '') !~ '^[0-9a-f]{64}$')
    or (p_pool = 'owner' and coalesce(p_subject, '') <> '') then
    raise exception using errcode = '22023', message = 'reserve_budget: invalid arguments';
  end if;
  -- One reservation of a pool at a time: two parallel calls cannot both take its last unit.
  perform pg_advisory_xact_lock(hashtextextended('core_budget:' || p_pool, 0));
  today := (now() at time zone 'utc')::date;
  select b.cap, b.used into pool_cap, pool_used from public.core_budget b
    where b.pool = p_pool and b.day = today and b.subject = '';
  pool_used := coalesce(pool_used, 0);
  if pool_cap is null then
    -- A new day keeps the cap of the last one.
    select b.cap into pool_cap from public.core_budget b
      where b.pool = p_pool and b.subject = '' and b.day < today and b.cap is not null order by b.day desc limit 1;
  end if;
  pool_cap := coalesce(pool_cap, 2000);
  if pool_used + p_cost > pool_cap then return 'pool'; end if;
  if p_pool = 'guest' then
    select b.used into network_used from public.core_budget b
      where b.pool = 'guest' and b.day = today and b.subject = p_subject;
    if found then
      if network_used + p_cost > 200 then return 'subject'; end if;
      update public.core_budget b set used = b.used + p_cost
        where b.pool = 'guest' and b.day = today and b.subject = p_subject;
    else
      select count(*) into networks from (select 1 from public.core_budget b
        where b.pool = 'guest' and b.day = today and b.subject <> '' limit 5000) counted;
      if networks < 5000 then
        insert into public.core_budget (pool, day, subject, used) values ('guest', today, p_subject, p_cost);
      end if;
    end if;
  end if;
  insert into public.core_budget as b (pool, day, subject, cap, used) values (p_pool, today, '', pool_cap, p_cost)
    on conflict (pool, day, subject) do update set used = b.used + excluded.used, cap = coalesce(b.cap, excluded.cap);
  return 'ok';
end;
$$;

-- C-11 step 6: the daily job (cron/monitor, 03:00 UTC) removes guest network rows from before yesterday. Pool rows stay:
-- they carry the caps. Answers the number of rows removed.
create function public.core_budget_sweep() returns integer
language sql security invoker set search_path = '' as $$
  with gone as (
    delete from public.core_budget
      where pool = 'guest' and subject <> '' and day < (now() at time zone 'utc')::date - 1
      returning 1
  )
  select count(*)::integer from gone;
$$;

-- The queue of TronGrid requests across every instance. A request takes the next start: not before now, the previous
-- start plus its gap, or the end of a suspension. Answers the milliseconds to wait, or null without writing when the
-- wait would exceed p_max_wait_ms (the request then gives up).
create function public.core_source_slot(p_source text, p_gap_ms integer, p_max_wait_ms integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  moment timestamptz;
  today date;
  queue timestamptz;
  held timestamptz;
  start timestamptz;
  wait integer;
begin
  if p_source is distinct from 'tron' or p_gap_ms is null or p_gap_ms < 0 or p_gap_ms > 60000
    or p_max_wait_ms is null or p_max_wait_ms < 0 then
    raise exception using errcode = '22023', message = 'core_source_slot: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('core_budget:' || p_source, 0));
  moment := clock_timestamp();
  today := (moment at time zone 'utc')::date;
  -- The newest row, also yesterday's: the queue continues across midnight.
  select b.next_at, b.held_until into queue, held from public.core_budget b
    where b.pool = p_source and b.subject = '' and b.day <= today order by b.day desc limit 1;
  start := greatest(moment, queue, held);
  wait := ceil(extract(epoch from start - moment) * 1000)::integer;
  if wait > p_max_wait_ms then return null; end if;
  insert into public.core_budget as b (pool, day, next_at, held_until, used)
    values (p_source, today, start + p_gap_ms * interval '1 millisecond', held, 1)
    on conflict (pool, day, subject) do update set next_at = excluded.next_at, used = b.used + 1;
  return wait;
end;
$$;

-- TronGrid suspended the site (HTTP 429, or a 403 temporary block): no request starts for p_ms, at most five minutes,
-- so a bad Retry-After cannot stop the source for long. p_ms = 0 only reads. Answers how many milliseconds the hold
-- still lasts.
create function public.core_source_hold(p_source text, p_ms integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  moment timestamptz;
  today date;
  queue timestamptz;
  held timestamptz;
begin
  if p_source is distinct from 'tron' or p_ms is null or p_ms < 0 then
    raise exception using errcode = '22023', message = 'core_source_hold: invalid arguments';
  end if;
  if p_ms > 0 then
    perform pg_advisory_xact_lock(hashtextextended('core_budget:' || p_source, 0));
  end if;
  moment := clock_timestamp();
  today := (moment at time zone 'utc')::date;
  select b.next_at, b.held_until into queue, held from public.core_budget b
    where b.pool = p_source and b.subject = '' and b.day <= today order by b.day desc limit 1;
  if p_ms > 0 then
    held := greatest(held, moment + least(p_ms, 300000) * interval '1 millisecond');
    insert into public.core_budget as b (pool, day, next_at, held_until) values (p_source, today, queue, held)
      on conflict (pool, day, subject) do update set held_until = excluded.held_until;
  end if;
  return greatest(0, ceil(extract(epoch from coalesce(held, moment) - moment) * 1000))::integer;
end;
$$;

-- The caps of the parts in bytes (section 8), in one place. Binary units: 1 MB here is 1,048,576 bytes, as Supabase
-- shows it. 'cases_day' is the daily limit of new case versions. PT-13 lowers 'cases' for a minute with
-- create or replace and then puts this definition back.
create function public.core_space_caps() returns table(part text, cap bigint)
language sql stable security invoker set search_path = '' as $$
  values ('database', 400::bigint * 1048576), ('guest_copies', 60::bigint * 1048576), ('cases', 100::bigint * 1048576),
    ('cases_day', 20::bigint * 1048576), ('other', 60::bigint * 1048576)
$$;

-- The bytes of each part now and its cap. 'database' is the whole database: the 400 MB mark. 'cases' also gives the
-- bytes of the versions saved in the last 30 days: the pace of its warning. 'other' is every other table.
create function public.core_space() returns table(part text, bytes bigint, cap bigint, added_30d bigint)
language sql stable security invoker set search_path = '' as $$
  with parts as (
    select case c.relname
        when 'wallet_check_snapshots' then 'guest_copies'
        when 'wallet_case_versions' then 'cases'
        when 'wallet_case_packages' then 'cases'
        when 'wallet_address_mentions' then 'cases'
        else 'other' end as part,
      pg_catalog.pg_total_relation_size(c.oid) as bytes
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    union all
    select 'database', pg_catalog.pg_database_size(pg_catalog.current_database())
  )
  select p.part, sum(p.bytes)::bigint, caps.cap,
    case when p.part = 'cases' then (select coalesce(sum(pg_catalog.pg_column_size(v.document)), 0)::bigint
      from public.wallet_case_versions v where v.created_at > now() - interval '30 days') end
  from parts p join public.core_space_caps() caps on caps.part = p.part
  group by p.part, caps.cap;
$$;

-- Whether p_added more bytes fit the part and stay under the 400 MB mark. S2 asks it for cases; a later wave that adds
-- a part adds its name here.
create function public.core_space_ok(p_part text, p_added bigint default 0) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  fits boolean;
begin
  if p_part is distinct from 'cases' then
    raise exception using errcode = '22023', message = 'core_space_ok: unknown part';
  end if;
  select bool_and(s.bytes + greatest(coalesce(p_added, 0), 0) <= s.cap) into fits
    from public.core_space() s where s.part in ('database', p_part);
  return coalesce(fits, false);
end;
$$;

-- The one check of case storage (section 8, «Сохранение дела на пределе», point 5), now with the part, the mark and
-- the daily limit. A refused package is still served to the owner (src/lib/cases/dossier-package.ts); a refused
-- version is a 409 (src/lib/api/owner-route.ts).
create or replace function public.enforce_wallet_case_storage_budget() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  case_owner uuid;
  used bigint;
  used_today bigint;
  added bigint;
  budget constant bigint := 100 * 1024 * 1024;
  day_cap bigint;
begin
  select owner_id into case_owner from public.wallet_cases where id = new.case_id;
  if case_owner is null then return new; end if;
  -- One save at a time per owner, so parallel saves cannot pass the budget together.
  perform pg_advisory_xact_lock(hashtextextended('wallet_case_storage:' || case_owner::text, 0));
  -- The size of the whole new row: one expression for both tables (PL/pgSQL checks every field it names).
  added := pg_column_size(new);
  select coalesce(sum(pg_column_size(v.document)), 0),
      coalesce(sum(pg_column_size(v.document)) filter (where v.created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc')), 0)
    into used, used_today
    from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id where c.owner_id = case_owner;
  used := used + (select coalesce(sum(pg_column_size(p.archive_base64)), 0)
    from public.wallet_case_packages p join public.wallet_cases c on c.id = p.case_id where c.owner_id = case_owner);
  used := used + 3 * (select coalesce(sum(pg_column_size(m.*)), 0) from public.wallet_address_mentions m where m.owner_id = case_owner);
  if used + added > budget then
    raise exception using errcode = 'WC413', message = 'case_storage_limit';
  end if;
  -- The part of cases and the 400 MB mark of the whole database.
  if not public.core_space_ok('cases', added) then
    raise exception using errcode = 'WC413', message = 'case_storage_limit';
  end if;
  -- At most 20 MiB of new versions a UTC day, so one session cannot fill the part in a day (C-12).
  if tg_table_name = 'wallet_case_versions' then
    select c.cap into day_cap from public.core_space_caps() c where c.part = 'cases_day';
    if used_today + added > day_cap then
      raise exception using errcode = 'WC414', message = 'case_daily_limit';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.reserve_budget(text, integer, text), public.core_budget_sweep(),
  public.core_source_slot(text, integer, integer), public.core_source_hold(text, integer), public.core_space_caps(),
  public.core_space(), public.core_space_ok(text, bigint) from public, anon, authenticated;
grant execute on function public.reserve_budget(text, integer, text), public.core_budget_sweep(),
  public.core_source_slot(text, integer, integer), public.core_source_hold(text, integer), public.core_space_caps(),
  public.core_space(), public.core_space_ok(text, bigint) to service_role;

commit;
