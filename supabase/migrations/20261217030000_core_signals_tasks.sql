-- Wave C2 «Одни „Входящие“», migration 1 of 3: the adding one (plan.md, C2; 01-core-cases.md; contract §6, §7;
-- ADR-001, ADR-002, ADR-047). New next to old: the previous release keeps writing wallet_monitor_events through the
-- 7-argument finish_wallet_monitor_scheduled until the deploy; the new release calls the 8-argument one, which hands the
-- signal to emit_signal. After the deploy migration 2 (20261217070100) copies the events and migration 3
-- (20261217070200) removes them; their names sort after every adding migration of the night (docs/RELEASE.ru.md).
--
-- 1. core_signals: append-only evidence of a source (a radar check today). The body is the exact envelope text; its sum
--    is checked by the table (C-22). Columns are derived from the body by emit_signal, never sent separately.
-- 2. core_tasks: the state of the review (ADR-002): triage (signals of one group), todo (the owner's own), notice (the
--    site's). Every change of a task writes one journal row in the same transaction (C-23).
-- 3. emit_signal: the one door for signals (steps 1–7 of 01-core-cases.md): checks, repeat, space, grouping into an
--    open task of at most 150 signals, the daily allowance of new tasks per source (C-38), a notice when signals are not
--    saved. A lock per owner and source keeps parallel runs inside the allowance.
-- 4. Space (00-security.md, section 8): the part «signals» of 30 MiB; core_space_caps, core_space and core_space_ok are
--    replaced here, 20261217010000 and 20261217020000 stay as they are.
-- 5. monitor.change: adding and removing a radar address writes one journal row (core test 29).
-- 6. read_legacy_alerts: the radar events from before C2 that are no signal, which 20261217070100 keeps as journal rows
--    `legacy.alert` (ADR-047: they stay in the address history). The new release reads them from its deploy on.
-- No function here is SECURITY DEFINER; the browser roles get nothing (C-07).
begin;

-- The journal learns the actions and objects of C2 (01-core-cases.md, «Журнал действий»).
alter table public.core_audit_log drop constraint core_audit_log_action_check;
alter table public.core_audit_log add constraint core_audit_log_action_check check (action in (
  'case.version', 'case.close', 'case.reopen', 'case.archive', 'case.restore', 'case.export',
  'evidence.backfill', 'evidence.mismatch', 'legacy.close', 'legacy.reopen',
  'task.open', 'task.start', 'task.release', 'task.close', 'task.reopen', 'task.priority', 'task.due', 'task.comment',
  'task.attach_case', 'task.open_case', 'task.acknowledge', 'signal.capped', 'monitor.change', 'legacy.alert_status', 'legacy.alert'));
alter table public.core_audit_log drop constraint core_audit_log_object_check;
alter table public.core_audit_log add constraint core_audit_log_object_check check (object_kind in ('case', 'evidence', 'task', 'monitor'));

create table public.core_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('triage', 'todo', 'notice')),
  -- The source of a triage task or of the signals a notice counts; null for the owner's own task.
  source text check (source ~ '^[a-z][a-z0-9_]{1,30}$'),
  -- triage: the groupKey of its signals; notice: core:<what>:<day>; todo: null.
  origin_ref text check (char_length(origin_ref) between 1 and 200),
  title text not null check (char_length(title) between 1 and 200),
  state text not null default 'open' check (state in ('open', 'in_work', 'done')),
  priority text not null check (priority in ('low', 'normal', 'high')),
  due_at timestamptz,
  case_id uuid references public.wallet_cases(id) on delete restrict,
  disposition text check (disposition in ('explained', 'accepted_practice', 'false_positive_logic', 'false_positive_data',
    'insufficient_data', 'not_recorded', 'acknowledged')),
  prior_task_id uuid references public.core_tasks(id) on delete restrict,
  -- «повтор»: the previous task of the group had a case; the new one is linked to it and does not reopen it.
  repeat boolean not null default false,
  signal_count integer not null default 0 check (signal_count between 0 and 150),
  max_severity text check (max_severity in ('low', 'medium', 'high')),
  -- The severity of the signal that opened a triage task: it decides which daily allowance the task used (C-38).
  opened_severity text check (opened_severity in ('low', 'medium', 'high')),
  -- A notice: how many signals were not saved.
  capped_count integer not null default 0 check (capped_count >= 0),
  rev integer not null default 0 check (rev >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'todo' or origin_ref is not null),
  check ((kind = 'triage') = (source is not null and opened_severity is not null) or kind = 'notice'),
  check (kind = 'triage' or signal_count = 0),
  check ((state = 'done') = (disposition is not null)),
  check ((disposition = 'acknowledged') = (kind = 'notice' and state = 'done'))
);
-- One open task per group while it holds fewer than 150 signals (ADR-002); a notice and a keyed todo exist once.
create unique index core_tasks_open_group on public.core_tasks (owner_id, origin_ref)
  where kind = 'triage' and state <> 'done' and signal_count < 150;
create unique index core_tasks_keyed on public.core_tasks (owner_id, kind, origin_ref)
  where kind = 'notice' or (kind = 'todo' and origin_ref is not null);
create index core_tasks_list on public.core_tasks (owner_id, state, created_at desc, id desc);
create index core_tasks_day on public.core_tasks (owner_id, source, created_at) where kind = 'triage';
create index core_tasks_case on public.core_tasks (case_id) where case_id is not null;
alter table public.core_tasks enable row level security;
revoke all on public.core_tasks from public, anon, authenticated, service_role;
grant select, insert, update on public.core_tasks to service_role;

create table public.core_signals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  received_at timestamptz not null default now(),
  -- The exact envelope text (contract §6), at most 16 KiB, and its sum (ADR-005).
  body text not null check (octet_length(body) <= 16384),
  sha256 text not null,
  source text not null check (source ~ '^[a-z][a-z0-9_]{1,30}$'),
  kind text not null check (kind in ('wallet.risk_changed', 'wallet.listed')),
  severity text not null check (severity in ('low', 'medium', 'high')),
  data_kind text not null check (data_kind in ('public', 'synthetic')),
  rule_code text not null,
  dedupe_key text not null check (char_length(dedupe_key) between 8 and 200),
  group_key text not null check (char_length(group_key) between 1 and 200),
  subject_keys text[] not null check (cardinality(subject_keys) between 1 and 20),
  detected_at timestamptz not null,
  task_id uuid not null references public.core_tasks(id) on delete restrict,
  check (sha256 = public.core_sha256(body)),
  unique (owner_id, dedupe_key)
);
create index core_signals_task on public.core_signals (task_id, received_at desc, id desc);
create index core_signals_group on public.core_signals (owner_id, group_key, received_at desc);
create index core_signals_subjects on public.core_signals using gin (subject_keys);
alter table public.core_signals enable row level security;
revoke all on public.core_signals from public, anon, authenticated, service_role;
grant select, insert on public.core_signals to service_role;

-- Signals are evidence: once written, never changed (C-22). Grants already refuse the server role; the trigger refuses
-- every role, the table owner included.
create function public.core_signals_append_only() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'WC403', message = 'core_signals is append-only';
end;
$$;
create trigger core_signals_no_update before update or delete on public.core_signals
  for each row execute function public.core_signals_append_only();
create trigger core_signals_no_truncate before truncate on public.core_signals
  for each statement execute function public.core_signals_append_only();

-- Space (00-security.md, section 8): «Сигналы и задачи» is a part of 30 MiB. Other caps as in 20261217020000.
create or replace function public.core_space_caps() returns table(part text, cap bigint)
language sql stable security invoker set search_path = '' as $$
  values ('database', 400::bigint * 1048576), ('reserve', 450::bigint * 1048576), ('guest_copies', 60::bigint * 1048576),
    ('cases', 100::bigint * 1048576), ('cases_day', 20::bigint * 1048576), ('audit', 20::bigint * 1048576),
    ('signals', 30::bigint * 1048576), ('other', 60::bigint * 1048576)
$$;

create or replace function public.core_space() returns table(part text, bytes bigint, cap bigint, added_30d bigint)
language sql stable security invoker set search_path = '' as $$
  with parts as (
    select case c.relname
        when 'wallet_check_snapshots' then 'guest_copies'
        when 'wallet_case_versions' then 'cases'
        when 'wallet_case_packages' then 'cases'
        when 'wallet_address_mentions' then 'cases'
        when 'core_audit_log' then 'audit'
        when 'core_signals' then 'signals'
        when 'core_tasks' then 'signals'
        else 'other' end as part,
      pg_catalog.pg_total_relation_size(c.oid) as bytes
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    union all
    select 'database', pg_catalog.pg_database_size(pg_catalog.current_database())
  )
  select p.part, sum(p.bytes)::bigint, caps.cap,
    case when p.part = 'cases' then (select coalesce(sum(pg_catalog.pg_column_size(v.document)), 0)::bigint
      from public.wallet_case_versions v where v.created_at > now() - interval '30 days')
      when p.part = 'signals' then (select coalesce(sum(pg_catalog.octet_length(s.body)), 0)::bigint
      from public.core_signals s where s.received_at > now() - interval '30 days') end
  from parts p join public.core_space_caps() caps on caps.part = p.part
  group by p.part, caps.cap;
$$;

-- 'cases' and 'signals': the part and the 400 MiB mark. 'reserve': the whole database stays under 450 MiB with p_added more.
create or replace function public.core_space_ok(p_part text, p_added bigint default 0) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  fits boolean;
begin
  if p_part = 'reserve' then
    select pg_catalog.pg_database_size(pg_catalog.current_database()) + greatest(coalesce(p_added, 0), 0) <= c.cap into fits
      from public.core_space_caps() c where c.part = 'reserve';
    return coalesce(fits, false);
  end if;
  if p_part is null or p_part not in ('cases', 'signals') then
    raise exception using errcode = '22023', message = 'core_space_ok: unknown part';
  end if;
  select bool_and(s.bytes + greatest(coalesce(p_added, 0), 0) <= s.cap) into fits
    from public.core_space() s where s.part in ('database', p_part);
  return coalesce(fits, false);
end;
$$;

-- Step 1 of emit_signal: what is wrong with an envelope, or null (contract §6). Every object is closed: a field that is
-- not in its list is refused (core test 10). Facts of the two radar kinds: the level and score after the check and the
-- reasons of the rise (ADR-047). A list entry name comes from a public list and is untrusted text (C-15): plain text
-- without control, direction or invisible marks, as untrustedText leaves it. Personal list matches never enter a
-- signal (C-33). The radar's own rules (security review of C2, L2), so that personal data cannot pass even if its code
-- sent some: its lists are the public lists of the check, and its one subject is the wallet of its group. Other
-- sources bring their own rules with their own wave.
create function public.core_signal_fault(p jsonb) returns text
language plpgsql immutable security invoker set search_path = '' as $$
declare
  item jsonb;
  reason jsonb;
  facts jsonb := p->'facts';
  listed boolean := false;
  stamp text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$';
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' then return 'envelope'; end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(p) k where k not in ('v', 'source', 'sourceRef', 'kind', 'rule', 'coRules',
      'severity', 'dataKind', 'subjects', 'occurredAt', 'detectedAt', 'coverage', 'dedupeKey', 'groupKey', 'facts')) then
    return 'unknown_field';
  end if;
  if p->'v' is distinct from '1'::jsonb then return 'v'; end if;
  if p->>'source' is distinct from 'monitor' or pg_catalog.jsonb_typeof(p->'source') <> 'string' then return 'source'; end if;
  item := p->'sourceRef';
  if pg_catalog.jsonb_typeof(item) is distinct from 'object'
      or exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('kind', 'id', 'sha256'))
      or item->>'kind' is distinct from 'report'
      or coalesce(item->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(item->>'sha256', '') !~ '^[0-9a-f]{64}$' then
    return 'sourceRef';
  end if;
  if p->>'kind' is null or p->>'kind' not in ('wallet.risk_changed', 'wallet.listed') then return 'kind'; end if;
  for item in select value from pg_catalog.jsonb_array_elements(pg_catalog.jsonb_build_array(p->'rule')
      || case when pg_catalog.jsonb_typeof(p->'coRules') = 'array' then p->'coRules' else '[]'::jsonb end) loop
    if pg_catalog.jsonb_typeof(item) is distinct from 'object'
        or exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('code', 'version'))
        or coalesce(item->>'code', '') !~ '^monitor\.(list|flag|level|score)$'
        or item->'version' is distinct from '1'::jsonb then
      return 'rule';
    end if;
  end loop;
  if p ? 'coRules' and (pg_catalog.jsonb_typeof(p->'coRules') <> 'array' or pg_catalog.jsonb_array_length(p->'coRules') > 20) then
    return 'coRules';
  end if;
  if p->>'severity' is null or p->>'severity' not in ('low', 'medium', 'high') then return 'severity'; end if;
  if p->>'dataKind' is null or p->>'dataKind' not in ('public', 'synthetic') then return 'dataKind'; end if;
  if pg_catalog.jsonb_typeof(p->'subjects') is distinct from 'array' or pg_catalog.jsonb_array_length(p->'subjects') not between 1 and 20
      or exists (select 1 from pg_catalog.jsonb_array_elements(p->'subjects') s
        where pg_catalog.jsonb_typeof(s) <> 'string' or s #>> '{}' !~ '^(wallet|tx):(tron|btc):[A-Za-z0-9]{1,100}$') then
    return 'subjects';
  end if;
  if p ? 'occurredAt' and p->'occurredAt' <> 'null'::jsonb and coalesce(p->>'occurredAt', '') !~ stamp then return 'occurredAt'; end if;
  if coalesce(p->>'detectedAt', '') !~ stamp then return 'detectedAt'; end if;
  item := p->'coverage';
  if pg_catalog.jsonb_typeof(item) is distinct from 'object'
      or exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('state', 'notes'))
      or item->>'state' is null or item->>'state' not in ('complete', 'partial')
      or pg_catalog.jsonb_typeof(item->'notes') is distinct from 'array' or pg_catalog.jsonb_array_length(item->'notes') > 20
      or exists (select 1 from pg_catalog.jsonb_array_elements(item->'notes') n
        where pg_catalog.jsonb_typeof(n) <> 'string' or n #>> '{}' !~ '^[a-z][a-z0-9_.]{0,60}$') then
    return 'coverage';
  end if;
  if pg_catalog.jsonb_typeof(p->'dedupeKey') is distinct from 'string' or pg_catalog.char_length(p->>'dedupeKey') not between 8 and 200 then
    return 'dedupeKey';
  end if;
  -- The radar groups by wallet: the group is the one subject (contract §6, `groupKey`).
  if pg_catalog.jsonb_typeof(p->'groupKey') is distinct from 'string' or p->>'groupKey' !~ '^wallet:(tron|btc):[A-Za-z0-9]{1,100}$'
      or not (p->'subjects') @> pg_catalog.jsonb_build_array(p->'groupKey') then
    return 'groupKey';
  end if;
  -- Another subject would put the task into another wallet's address search.
  if p->>'source' = 'monitor' and p->'subjects' <> pg_catalog.jsonb_build_array(p->'groupKey') then return 'subjects'; end if;
  if pg_catalog.jsonb_typeof(facts) is distinct from 'object' or pg_catalog.octet_length(facts::text) > 8192
      or exists (select 1 from pg_catalog.jsonb_object_keys(facts) k where k not in ('level', 'score', 'reasons'))
      or facts->>'level' is null or facts->>'level' not in ('low', 'medium', 'high')
      or (facts ? 'score' and facts->'score' <> 'null'::jsonb and (pg_catalog.jsonb_typeof(facts->'score') <> 'number'
        or (facts->>'score')::numeric not between 0 and 100))
      or pg_catalog.jsonb_typeof(facts->'reasons') is distinct from 'array'
      or pg_catalog.jsonb_array_length(facts->'reasons') not between 1 and 20 then
    return 'facts';
  end if;
  for reason in select value from pg_catalog.jsonb_array_elements(facts->'reasons') loop
    if pg_catalog.jsonb_typeof(reason) is distinct from 'object' then return 'facts'; end if;
    case reason->>'kind'
      when 'list' then
        listed := true;
        if exists (select 1 from pg_catalog.jsonb_object_keys(reason) k where k not in ('kind', 'code', 'name'))
            or coalesce(reason->>'code', '') !~ '^[A-Z][A-Z0-9_]{1,63}$'
            or (p->>'source' = 'monitor'
              and reason->>'code' not in ('OFAC_SDN_MATCH', 'OFAC_COUNTERPARTY', 'USDT_FROZEN', 'FROZEN_COUNTERPARTY'))
            or (reason ? 'name' and (pg_catalog.jsonb_typeof(reason->'name') <> 'string'
              or pg_catalog.char_length(reason->>'name') not between 1 and 200
              or reason->>'name' ~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]')) then
          return 'facts';
        end if;
      when 'flag' then
        if exists (select 1 from pg_catalog.jsonb_object_keys(reason) k where k not in ('kind', 'code'))
            or coalesce(reason->>'code', '') !~ '^[A-Z][A-Z0-9_]{1,63}$' then
          return 'facts';
        end if;
      when 'level' then
        if exists (select 1 from pg_catalog.jsonb_object_keys(reason) k where k not in ('kind', 'before', 'after'))
            or reason->>'before' is null or reason->>'before' not in ('low', 'medium', 'high')
            or reason->>'after' is null or reason->>'after' not in ('low', 'medium', 'high') then
          return 'facts';
        end if;
      when 'score' then
        if exists (select 1 from pg_catalog.jsonb_object_keys(reason) k where k not in ('kind', 'reference', 'score'))
            or pg_catalog.jsonb_typeof(reason->'reference') is distinct from 'number'
            or pg_catalog.jsonb_typeof(reason->'score') is distinct from 'number'
            or (reason->>'reference')::numeric not between 0 and 100 or (reason->>'score')::numeric not between 0 and 100 then
          return 'facts';
        end if;
      else return 'facts';
    end case;
  end loop;
  -- A list match is the strong kind; every other rise is a change of risk (ADR-047).
  if listed <> (p->>'kind' = 'wallet.listed') then return 'kind'; end if;
  return null;
end;
$$;

-- How many new tasks a source may still open today (UTC): strong signals have their own 10, the others share 40
-- (C-38). Callable inside the transaction of another function: it reads, takes no lock and writes nothing.
create function public.core_signal_allowance(p_owner uuid, p_source text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'high', greatest(10 - count(*) filter (where t.opened_severity = 'high'), 0),
    'shared', greatest(40 - count(*) filter (where t.opened_severity in ('low', 'medium')), 0))
  from public.core_tasks t
  where t.owner_id = p_owner and t.kind = 'triage' and t.source = p_source
    and t.created_at >= (pg_catalog.date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
$$;

-- A signal that was not saved: the notice of the day counts it (core test 9). Its first count writes the one journal
-- row `signal.capped`; later counts change only the number, so a flood does not flood the journal.
create function public.core_cap_notice(p_owner uuid, p_source text, p_reason text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  day text := pg_catalog.to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
  ref text := 'core:' || p_reason || ':' || p_source || ':' || day;
  notice uuid;
begin
  update public.core_tasks set capped_count = capped_count + 1, updated_at = now()
    where owner_id = p_owner and kind = 'notice' and origin_ref = ref returning id into notice;
  if found then return notice; end if;
  insert into public.core_tasks (owner_id, kind, source, origin_ref, title, priority, due_at, capped_count)
    values (p_owner, 'notice', p_source, ref, ref, 'high', now() + interval '1 day', 1) returning id into notice;
  perform public.core_audit(p_owner, 'system', 'signal.capped', 'task', notice::text,
    pg_catalog.jsonb_build_object('source', p_source, 'reason', p_reason, 'day', day));
  return notice;
end;
$$;

-- The title of a triage task: the kind and the shortened subject (templates come with D1b). Pages show their own words.
create function public.core_task_title(p_kind text, p_group text) returns text
language sql immutable security invoker set search_path = ''
return pg_catalog.left(p_kind || ' · ' || pg_catalog.split_part(p_group, ':', 2) || ' '
  || pg_catalog.left(pg_catalog.split_part(p_group, ':', 3), 6) || '…' || pg_catalog.right(pg_catalog.split_part(p_group, ':', 3), 4), 200);

-- The one door for signals (01-core-cases.md, «emit_signal»). Returns {result: stored|duplicate|capped, signal_id, task_id}.
-- A refused envelope raises 22023 with the field at step 1 and writes nothing.
create function public.emit_signal(p_owner uuid, p_body text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  envelope jsonb;
  fault text;
  src text;
  sev text;
  group_key text;
  existing public.core_signals%rowtype;
  task public.core_tasks%rowtype;
  prior public.core_tasks%rowtype;
  allowance jsonb;
  case_closed boolean;
  next_priority text;
  signal uuid := gen_random_uuid();
  ranks jsonb := '{"low": 1, "medium": 2, "high": 3}';
begin
  -- Step 1: text, version, sizes, closed lists.
  if p_owner is null or p_body is null or pg_catalog.octet_length(p_body) > 16384 then
    raise exception using errcode = '22023', message = 'emit_signal: size';
  end if;
  begin
    envelope := p_body::jsonb;
  exception when others then
    raise exception using errcode = '22023', message = 'emit_signal: text';
  end;
  -- The stored text is the canonical text of the object that was checked: no repeated keys, nothing hidden around it.
  if envelope::text <> p_body then raise exception using errcode = '22023', message = 'emit_signal: text'; end if;
  fault := public.core_signal_fault(envelope);
  if fault is not null then raise exception using errcode = '22023', message = 'emit_signal: ' || fault; end if;
  src := envelope->>'source';
  sev := envelope->>'severity';
  group_key := envelope->>'groupKey';
  -- Parallel runs of one source for one owner take turns, so they cannot pass the allowance together (C-38).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core_signal:' || p_owner::text || ':' || src, 0));
  -- Step 2: the same signal again writes nothing (C-14).
  select * into existing from public.core_signals where owner_id = p_owner and dedupe_key = envelope->>'dedupeKey';
  if found then
    return pg_catalog.jsonb_build_object('result', 'duplicate', 'signal_id', existing.id, 'task_id', existing.task_id);
  end if;
  -- Step 3: the part and the 400 MiB mark (C-39). The source sends it again on its next run.
  if not public.core_space_ok('signals', pg_catalog.octet_length(p_body) + 512) then
    perform public.core_cap_notice(p_owner, src, 'space');
    return pg_catalog.jsonb_build_object('result', 'capped', 'reason', 'space');
  end if;
  -- Step 4: an open task of the group with room joins the signal: no allowance, no journal row.
  select * into task from public.core_tasks
    where owner_id = p_owner and kind = 'triage' and origin_ref = group_key and state <> 'done' and signal_count < 150
    for update;
  if found then
    insert into public.core_signals (id, owner_id, body, sha256, source, kind, severity, data_kind, rule_code, dedupe_key, group_key,
        subject_keys, detected_at, task_id)
      values (signal, p_owner, p_body, public.core_sha256(p_body), src, envelope->>'kind', sev, envelope->>'dataKind', envelope->'rule'->>'code',
        envelope->>'dedupeKey', group_key, array(select pg_catalog.jsonb_array_elements_text(envelope->'subjects')),
        (envelope->>'detectedAt')::timestamptz, task.id);
    -- A strong signal raises the task to high with a deadline of at most one day.
    update public.core_tasks set signal_count = signal_count + 1,
        max_severity = case when (ranks->>sev)::int > (ranks->>coalesce(max_severity, 'low'))::int then sev else max_severity end,
        priority = case when sev = 'high' then 'high' else priority end,
        due_at = case when sev = 'high' then least(coalesce(due_at, 'infinity'), now() + interval '1 day') else due_at end,
        rev = rev + case when sev = 'high' and (priority <> 'high' or due_at is null or due_at > now() + interval '1 day') then 1 else 0 end,
        updated_at = now()
      where id = task.id;
    return pg_catalog.jsonb_build_object('result', 'stored', 'signal_id', signal, 'task_id', task.id);
  end if;
  -- Step 5: a new task spends the allowance of its class.
  allowance := public.core_signal_allowance(p_owner, src);
  if (case when sev = 'high' then allowance->>'high' else allowance->>'shared' end)::int <= 0 then
    perform public.core_cap_notice(p_owner, src, 'flood');
    return pg_catalog.jsonb_build_object('result', 'capped', 'reason', 'allowance');
  end if;
  -- Step 6: the previous task of the group; its case carries over and is not reopened («повтор»).
  select * into prior from public.core_tasks where owner_id = p_owner and kind = 'triage' and origin_ref = group_key
    order by created_at desc, id desc limit 1;
  if prior.case_id is not null then
    select status = 'closed' into case_closed from public.wallet_cases where id = prior.case_id and owner_id = p_owner;
  end if;
  next_priority := case when coalesce(case_closed, false) or sev = 'high' then 'high' when sev = 'medium' then 'normal' else 'low' end;
  insert into public.core_tasks (owner_id, kind, source, origin_ref, title, priority, due_at, case_id, prior_task_id, repeat,
      signal_count, max_severity, opened_severity)
    values (p_owner, 'triage', src, group_key,
      public.core_task_title(envelope->>'kind', group_key),
      next_priority, now() + case next_priority when 'high' then interval '1 day' when 'normal' then interval '7 days' else interval '20 days' end,
      prior.case_id, prior.id, prior.case_id is not null, 1, sev, sev)
    returning * into task;
  -- Step 7: the signal, then the one journal row of the opening.
  insert into public.core_signals (id, owner_id, body, sha256, source, kind, severity, data_kind, rule_code, dedupe_key, group_key,
      subject_keys, detected_at, task_id)
    values (signal, p_owner, p_body, public.core_sha256(p_body), src, envelope->>'kind', sev, envelope->>'dataKind', envelope->'rule'->>'code',
      envelope->>'dedupeKey', group_key, array(select pg_catalog.jsonb_array_elements_text(envelope->'subjects')),
      (envelope->>'detectedAt')::timestamptz, task.id);
  perform public.core_audit(p_owner, 'system', 'task.open', 'task', task.id::text, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'kind', 'triage', 'source', src, 'groupKey', group_key, 'signal', signal, 'sha256', public.core_sha256(p_body), 'severity', sev,
    'priority', next_priority, 'prior', prior.id, 'case', prior.case_id, 'repeat', case when prior.case_id is not null then true end)));
  return pg_catalog.jsonb_build_object('result', 'stored', 'signal_id', signal, 'task_id', task.id);
end;
$$;

-- The owner's own task (POST /api/tasks): at most 200 open, a title of 1 to 200 characters, an optional deadline and case.
-- A new task row needs room in the part «signals» and under the 400 MiB mark (C-39); changing a task does not.
create function public.open_todo(p_owner uuid, p_title text, p_due timestamptz, p_case uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  title text := pg_catalog.btrim(coalesce(p_title, ''));
  task uuid;
begin
  if pg_catalog.char_length(title) not between 1 and 200 or title ~ '[[:cntrl:]]' then
    return pg_catalog.jsonb_build_object('result', 'invalid_title');
  end if;
  if p_due is not null and (p_due <= now() or p_due > now() + interval '366 days') then
    return pg_catalog.jsonb_build_object('result', 'invalid_due');
  end if;
  if p_case is not null and not exists (select 1 from public.wallet_cases where id = p_case and owner_id = p_owner) then
    return pg_catalog.jsonb_build_object('result', 'not_found');
  end if;
  if not public.core_space_ok('signals', 1024) then
    return pg_catalog.jsonb_build_object('result', 'space');
  end if;
  -- Per-owner limit counted under a lock (C-12), like the case limit of S2.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core_todo:' || p_owner::text, 0));
  if (select count(*) from public.core_tasks where owner_id = p_owner and kind = 'todo' and state <> 'done') >= 200 then
    return pg_catalog.jsonb_build_object('result', 'todo_limit');
  end if;
  insert into public.core_tasks (owner_id, kind, title, priority, due_at, case_id)
    values (p_owner, 'todo', title, 'normal', coalesce(p_due, now() + interval '7 days'), p_case) returning id into task;
  perform public.core_audit(p_owner, 'owner', 'task.open', 'task', task::text, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'kind', 'todo', 'title', title, 'case', p_case, 'priority', 'normal')));
  return pg_catalog.jsonb_build_object('result', 'saved', 'task_id', task);
end;
$$;

-- A change of state, priority or deadline of a task (01-core-cases.md, «Состояния»). The revision must be the one the
-- page read (core test 18). A task cannot be closed with a suspicion code: that needs a case. One journal row each.
create function public.task_transition(p_owner uuid, p_task uuid, p_rev integer, p_action text, p_detail jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  prior public.core_tasks%rowtype;
  reason text := pg_catalog.btrim(coalesce(p_detail->>'reason', ''));
  code text := p_detail->>'disposition';
  next_state text;
  next_priority text;
  next_due timestamptz;
begin
  if p_action is null or p_action not in ('start', 'release', 'close', 'reopen', 'priority', 'due', 'acknowledge') then
    return 'invalid_action';
  end if;
  select * into prior from public.core_tasks where id = p_task and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if p_rev is distinct from prior.rev then return 'conflict'; end if;
  if (p_action = 'start' and (prior.state <> 'open' or prior.kind = 'notice'))
    or (p_action = 'release' and prior.state <> 'in_work')
    or (p_action = 'close' and (prior.state = 'done' or prior.kind = 'notice'))
    or (p_action = 'reopen' and (prior.state <> 'done' or prior.kind = 'notice'))
    or (p_action in ('priority', 'due') and prior.state = 'done')
    or (p_action = 'acknowledge' and (prior.kind <> 'notice' or prior.state = 'done')) then
    return 'invalid_transition';
  end if;
  if p_action in ('close', 'reopen') and (pg_catalog.char_length(reason) not between 20 and 2000 or pg_catalog.octet_length(reason) > 6000) then
    return 'invalid_reason';
  end if;
  if p_action = 'close' then
    if code in ('suspicion', 'other_unfair_practice') then return 'needs_case'; end if;
    if code is null or code not in ('explained', 'accepted_practice', 'false_positive_logic', 'false_positive_data', 'insufficient_data') then
      return 'invalid_disposition';
    end if;
  end if;
  -- A reopened group task must not stand next to another open task of the same group.
  if p_action = 'reopen' and prior.kind = 'triage' and prior.signal_count < 150 and exists (select 1 from public.core_tasks
      where owner_id = p_owner and kind = 'triage' and origin_ref = prior.origin_ref and state <> 'done' and signal_count < 150) then
    return 'group_open';
  end if;
  if p_action = 'priority' then
    next_priority := p_detail->>'priority';
    if next_priority is null or next_priority not in ('low', 'normal', 'high') then return 'invalid_priority'; end if;
  end if;
  if p_action = 'due' then
    if coalesce(p_detail->>'dueAt', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$' then return 'invalid_due'; end if;
    begin
      next_due := (p_detail->>'dueAt')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then
      return 'invalid_due';
    end;
    if next_due <= now() or next_due > now() + interval '366 days' then return 'invalid_due'; end if;
  end if;
  next_state := case p_action when 'start' then 'in_work' when 'release' then 'open' when 'close' then 'done'
    when 'acknowledge' then 'done' when 'reopen' then 'in_work' else prior.state end;
  update public.core_tasks set
    state = next_state,
    disposition = case p_action when 'close' then code when 'acknowledge' then 'acknowledged' when 'reopen' then null else disposition end,
    priority = coalesce(next_priority, priority),
    due_at = case when p_action = 'due' then next_due
      when p_action = 'reopen' then now() + case prior.priority when 'high' then interval '1 day' when 'normal' then interval '7 days' else interval '20 days' end
      else due_at end,
    rev = rev + 1, updated_at = now()
  where id = p_task and owner_id = p_owner;
  perform public.core_audit(p_owner, 'owner', 'task.' || p_action, 'task', p_task::text, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'rev', prior.rev + 1,
    'from', case when next_state <> prior.state then prior.state end,
    'to', case when next_state <> prior.state then next_state end,
    'disposition', case p_action when 'close' then code when 'acknowledge' then 'acknowledged' end,
    'previousDisposition', case when p_action = 'reopen' then prior.disposition end,
    'codes', case when p_action = 'close' then 2 end,
    'reason', case when p_action in ('close', 'reopen') then reason end,
    'priority', next_priority,
    'dueAt', case when p_action = 'due' then pg_catalog.to_char(next_due at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end)));
  return 'saved';
end;
$$;

-- A comment is a journal row; there is no table of comments. 50 a day on one task (C-12); the author's 2,000 rows a day
-- are the journal's own limit (WC429).
create function public.task_comment(p_owner uuid, p_task uuid, p_text text) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  body text := pg_catalog.btrim(coalesce(p_text, ''));
begin
  perform 1 from public.core_tasks where id = p_task and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if pg_catalog.char_length(body) not between 1 and 2000 or pg_catalog.octet_length(body) > 6000 then return 'invalid_comment'; end if;
  if (select count(*) from public.core_audit_log where owner_id = p_owner and object_kind = 'task' and object_id = p_task::text
      and action = 'task.comment' and at >= (pg_catalog.date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')) >= 50 then
    return 'comment_limit';
  end if;
  perform public.core_audit(p_owner, 'owner', 'task.comment', 'task', p_task::text, pg_catalog.jsonb_build_object('text', body));
  return 'saved';
end;
$$;

-- Links a task to an existing case of the owner. The case is not changed (its versions are its own).
create function public.task_link_case(p_owner uuid, p_task uuid, p_rev integer, p_case uuid) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  prior public.core_tasks%rowtype;
begin
  select * into prior from public.core_tasks where id = p_task and owner_id = p_owner for update;
  if not found or not exists (select 1 from public.wallet_cases where id = p_case and owner_id = p_owner and not archived) then
    return 'not_found';
  end if;
  if p_rev is distinct from prior.rev then return 'conflict'; end if;
  if prior.state = 'done' or prior.kind = 'notice' or prior.case_id is not distinct from p_case then return 'invalid_transition'; end if;
  update public.core_tasks set case_id = p_case, rev = rev + 1, updated_at = now() where id = p_task;
  perform public.core_audit(p_owner, 'owner', 'task.attach_case', 'task', p_task::text, pg_catalog.jsonb_strip_nulls(
    pg_catalog.jsonb_build_object('rev', prior.rev + 1, 'case', p_case, 'previousCase', prior.case_id)));
  return 'saved';
end;
$$;

-- Opens a case from a task (replaces open_wallet_monitor_case). Two changes, two rows: the first version of the case
-- (`case.version`, written by commit_wallet_case) and the task that now works in it (`task.open_case`). A repeat with
-- the same case id writes nothing.
create function public.task_open_case(p_owner uuid, p_task uuid, p_rev integer, p_case uuid, p_document jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  prior public.core_tasks%rowtype;
  version integer;
begin
  select * into prior from public.core_tasks where id = p_task and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if prior.case_id = p_case then return 'saved'; end if;
  if p_rev is distinct from prior.rev then return 'conflict'; end if;
  if prior.state = 'done' or prior.kind = 'notice' or prior.case_id is not null
      or exists (select 1 from public.wallet_cases where id = p_case and owner_id = p_owner) then
    return 'invalid_transition';
  end if;
  -- The id is new for this owner (checked above), so the first version is 1; anything else (a race with another request,
  -- or an id another owner holds) writes nothing and stops here.
  version := public.commit_wallet_case(p_owner, 'owner', p_case, 0, p_document);
  if version is distinct from 1 then
    raise exception using errcode = 'WC409', message = 'task_open_case: case exists';
  end if;
  update public.core_tasks set case_id = p_case, state = 'in_work', rev = rev + 1, updated_at = now() where id = p_task;
  perform public.core_audit(p_owner, 'owner', 'task.open_case', 'task', p_task::text, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'rev', prior.rev + 1, 'case', p_case, 'version', 1,
    'from', case when prior.state <> 'in_work' then prior.state end, 'to', case when prior.state <> 'in_work' then 'in_work' end)));
  return 'saved';
end;
$$;

-- What needs the owner now (05-app.md, «Входящие»): an open high task not started, an overdue task, an open notice.
create function public.core_inbox_badge(p_owner uuid) returns integer
language sql stable security invoker set search_path = '' as $$
  select count(*)::integer from public.core_tasks
  where owner_id = p_owner and state <> 'done'
    and ((state = 'open' and (priority = 'high' or kind = 'notice')) or due_at < now());
$$;

-- One page of tasks, newest first; the cursor is the last row's time and id. Counts by state for the tabs.
create function public.list_core_tasks(p_owner uuid, p_state text, p_kind text, p_priority text, p_case uuid, p_source text,
  p_before timestamptz, p_before_id uuid, p_limit integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'owner_id' order by t.created_at desc, t.id desc) from (
      select * from public.core_tasks
      where owner_id = p_owner and (p_state is null or state = p_state) and (p_kind is null or kind = p_kind)
        and (p_priority is null or priority = p_priority) and (p_case is null or case_id = p_case)
        and (p_source is null or source = p_source)
        and (p_before is null or (created_at, id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by created_at desc, id desc limit least(greatest(coalesce(p_limit, 30), 0), 100)) t), '[]'::jsonb),
    'counts', (select pg_catalog.jsonb_build_object(
      'open', count(*) filter (where state = 'open'), 'in_work', count(*) filter (where state = 'in_work'),
      'done', count(*) filter (where state = 'done'))
      from public.core_tasks where owner_id = p_owner and (p_source is null or source = p_source)),
    'badge', public.core_inbox_badge(p_owner));
$$;

-- One task with at most 150 of its signals (exact text and sum) and its journal rows.
create function public.read_core_task(p_owner uuid, p_task uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(t) - 'owner_id',
    'signals', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', s.id, 'received_at', s.received_at,
        'body', s.body, 'sha256', s.sha256) order by s.received_at desc, s.id desc)
      from (select * from public.core_signals where task_id = t.id and owner_id = p_owner
        order by received_at desc, id desc limit 150) s), '[]'::jsonb),
    'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('seq', a.seq, 'at', a.at, 'actor_kind', a.actor_kind,
        'action', a.action, 'detail', a.detail) order by a.seq)
      from public.core_audit_log a where a.owner_id = p_owner and a.object_kind = 'task' and a.object_id = t.id::text), '[]'::jsonb))
  from public.core_tasks t where t.id = p_task and t.owner_id = p_owner;
$$;

-- The tasks of one case for its dossier (core test 11): at most 100, oldest first, each with the last reason the owner gave
-- to close or reopen it.
create function public.read_case_tasks(p_owner uuid, p_case uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', t.id, 'kind', t.kind, 'source', t.source,
      'origin_ref', t.origin_ref, 'title', t.title, 'state', t.state, 'priority', t.priority, 'disposition', t.disposition,
      'signal_count', t.signal_count, 'created_at', t.created_at, 'updated_at', t.updated_at,
      'reason', (select a.detail::jsonb->>'reason' from public.core_audit_log a where a.owner_id = p_owner and a.object_kind = 'task'
        and a.object_id = t.id::text and a.action in ('task.close', 'task.reopen') order by a.seq desc limit 1))
    order by t.created_at, t.id), '[]'::jsonb)
  from (select * from public.core_tasks where owner_id = p_owner and case_id = p_case order by created_at, id limit 100) t;
$$;

-- Radar events from before C2 that are no signal (a fall, new transfers, a methodology change, a rise of personal lists
-- only): 20261217070100 keeps each as one journal row `legacy.alert` on its monitor, and its old status changes as rows
-- `legacy.alert_status` (ADR-047: they stay in the address history). Read-only, newest first, 30 a page and one more to
-- tell that there are more: the events of a wallet (`wallet:<network>:<address>`) for the address history, or the one
-- event a case cites by id. Each with its status changes, oldest first.
create function public.read_legacy_alerts(p_owner uuid, p_wallet text, p_alert uuid, p_offset integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('monitor', a.object_id, 'alert', a.detail,
      'history', (select coalesce(pg_catalog.jsonb_agg(h.detail::jsonb order by (h.detail::jsonb->>'revision')::integer, h.seq), '[]'::jsonb)
        from public.core_audit_log h where h.owner_id = p_owner and h.object_kind = 'monitor' and h.object_id = a.object_id
          and h.action = 'legacy.alert_status' and h.detail::jsonb->>'alert' = a.detail->>'alert'))
    order by a.detail->>'createdAt' desc, a.seq desc), '[]'::jsonb)
  from (select l.seq, l.object_id, l.detail::jsonb as detail from public.core_audit_log l
    where l.owner_id = p_owner and l.object_kind = 'monitor' and l.action = 'legacy.alert'
      and (p_wallet is not null or p_alert is not null)
      and (p_wallet is null or l.detail::jsonb->>'wallet' = p_wallet)
      and (p_alert is null or l.detail::jsonb->>'alert' = p_alert::text)
    order by l.detail::jsonb->>'createdAt' desc, l.seq desc
    offset greatest(coalesce(p_offset, 0), 0) limit 31) a;
$$;

-- The site's notices (C-36, C-39): a changed second factor (high, one a day) and parts at 80 % of their cap (one a day).
create function public.core_notice(p_owner uuid, p_what text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  ref text := 'core:' || p_what || ':' || pg_catalog.to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
  notice uuid;
begin
  if p_what is null or p_what not in ('factor_changed', 'space') then
    raise exception using errcode = '22023', message = 'core_notice: unknown notice';
  end if;
  insert into public.core_tasks (owner_id, kind, origin_ref, title, priority, due_at)
    values (p_owner, 'notice', ref, ref, case p_what when 'factor_changed' then 'high' else 'normal' end,
      now() + case p_what when 'factor_changed' then interval '1 day' else interval '7 days' end)
    on conflict (owner_id, kind, origin_ref) where kind = 'notice' or (kind = 'todo' and origin_ref is not null) do nothing
    returning id into notice;
  if notice is not null then
    perform public.core_audit(p_owner, 'system', 'task.open', 'task', notice::text,
      pg_catalog.jsonb_build_object('kind', 'notice', 'notice', p_what));
  end if;
  return notice;
end;
$$;

-- The daily job: each owner who keeps data here (reports, cases or tasks) gets the space notice when a part has reached
-- 80 % of its cap. The list comes from the site's own tables: the server role reads nothing of auth.
create function public.core_space_notices() returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  person uuid;
  opened integer := 0;
begin
  if not exists (select 1 from public.core_space() s where s.bytes >= 0.8 * s.cap) then return 0; end if;
  for person in select o.owner_id from public.wallet_reports o union select c.owner_id from public.wallet_cases c
      union select t.owner_id from public.core_tasks t loop
    if public.core_notice(person, 'space') is not null then opened := opened + 1; end if;
  end loop;
  return opened;
end;
$$;

-- Adding and removing a radar address writes one row `monitor.change` (core test 29): removing silences its signals,
-- so the journal shows it. Archived is next_check_at = infinity; start_wallet_monitor adds or brings one back.
-- The table owner (a migration, or cases.py restoring a backup together with its journal) writes none: the restored
-- journal already holds the rows of the restored addresses, as the C1 checks of cases exempt it too.
create function public.core_monitor_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  change text;
  table_owner boolean;
begin
  select pg_catalog.pg_get_userbyid(c.relowner) = current_user into table_owner from pg_catalog.pg_class c where c.oid = tg_relid;
  if table_owner then
    return null;
  end if;
  if tg_op = 'INSERT' then
    change := 'add';
  elsif old.next_check_at = 'infinity'::timestamptz and new.next_check_at <> 'infinity'::timestamptz then
    change := 'add';
  elsif old.next_check_at <> 'infinity'::timestamptz and new.next_check_at = 'infinity'::timestamptz then
    change := 'remove';
  else
    return null;
  end if;
  perform public.core_audit(new.owner_id, 'owner', 'monitor.change', 'monitor', new.id::text,
    pg_catalog.jsonb_build_object('change', change, 'chain', new.chain, 'address', new.address));
  return null;
end;
$$;
create trigger core_monitor_change after insert or update of next_check_at on public.wallet_monitors
  for each row execute function public.core_monitor_change();

-- The radar check of the new release: as the 7-argument one (20261201104100 and 20261130053740), but a rise goes to
-- emit_signal instead of wallet_monitor_events (ADR-047). `p_signal` is the envelope without `sourceRef`, which names
-- the report saved here; it is a radar signal about this monitor's own wallet (security review of C2, L2). A signal that
-- is not saved (capped) keeps the baseline: nothing of the check is kept, so the next run sees the same rise and sends it
-- again. Returns -1 stale, 0 unchanged, 1 changed, 2 capped.
create function public.finish_wallet_monitor_scheduled(
  p_monitor uuid, p_baseline uuid, p_lease timestamptz, p_report jsonb, p_digest text, p_changes jsonb, p_next timestamptz, p_signal jsonb
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  m public.wallet_monitors%rowtype;
  next_report uuid;
  new_transactions jsonb;
  changed boolean;
  coverage_changed boolean;
  emitted jsonb;
begin
  if p_next is null or not isfinite(p_next) or p_next <= statement_timestamp() then
    raise exception 'Invalid monitoring schedule';
  end if;
  select * into m from public.wallet_monitors
  where id = p_monitor and active and check_lease_until = p_lease and p_lease > statement_timestamp()
    and next_check_at = p_lease and current_report_id = p_baseline
  for update;
  if not found then return -1; end if;
  if p_report->>'chain' is distinct from m.chain or p_report->>'address' is distinct from m.address
     or p_report->'complete' is distinct from 'true'::jsonb or jsonb_typeof(p_changes) is distinct from 'object'
     or (p_signal is not null and (jsonb_typeof(p_signal) is distinct from 'object' or p_changes->'rise' is null
       or p_signal->>'source' is distinct from 'monitor'
       or p_signal->>'groupKey' is distinct from 'wallet:' || case m.chain when 'bitcoin' then 'btc' else m.chain end || ':' || m.address)) then
    raise exception 'Invalid monitoring result';
  end if;
  select (r.report->>'coverage') is distinct from (p_report->>'coverage') into coverage_changed
  from public.wallet_reports r where r.id = p_baseline and r.owner_id = m.owner_id;
  -- A different scope establishes a new baseline. Keep genuine transaction and personal-list changes.
  if coverage_changed then p_changes := p_changes - 'risk'; end if;
  -- New transactions: neither seen by this monitor nor in the baseline's evidence. They are written only if the check is kept.
  select jsonb_agg(t.id order by t.id) into new_transactions
  from (select distinct lower(tx.id) as id from jsonb_array_elements_text(coalesce(p_changes->'transactions', '[]'::jsonb)) tx(id)
    where lower(tx.id) ~ '^[a-f0-9]{64}$') t
  where not exists (select 1 from public.wallet_monitor_seen_transactions s where s.monitor_id = m.id and s.tx_id = t.id)
    and not exists (select 1 from public.wallet_reports r
      cross join lateral jsonb_array_elements(coalesce(r.report->'evidence', '[]'::jsonb)) e(value)
      where r.id = p_baseline and r.owner_id = m.owner_id and lower(e.value->>'txId') = t.id);
  p_changes := p_changes - 'transactions';
  if new_transactions is not null then
    p_changes := p_changes || jsonb_build_object('transactions', new_transactions);
  end if;
  changed := p_changes <> '{}'::jsonb;
  if changed or coverage_changed then
    next_report := gen_random_uuid();
    if p_signal is not null then
      emitted := public.emit_signal(m.owner_id, (p_signal || jsonb_build_object('sourceRef',
        jsonb_build_object('kind', 'report', 'id', next_report, 'sha256', public.core_sha256(p_report::text))))::text);
      if emitted->>'result' = 'capped' then
        update public.wallet_monitors set check_lease_until = null, next_check_at = p_next, last_error = null where id = m.id;
        return 2;
      end if;
    end if;
    if (select count(*) from public.wallet_reports where owner_id = m.owner_id) >= 1000 then
      raise exception 'Report limit reached';
    end if;
    insert into public.wallet_reports (id, owner_id, chain, address, report, digest, generated_at)
    values (next_report, m.owner_id, m.chain, m.address, p_report, p_digest, (p_report->>'generatedAt')::timestamptz);
  end if;
  insert into public.wallet_monitor_seen_transactions (monitor_id, tx_id)
  select m.id, lower(tx.value->>'txId')
  from public.wallet_reports r
  cross join lateral jsonb_array_elements(coalesce(r.report->'evidence', '[]'::jsonb)) tx(value)
  where r.id = p_baseline and r.owner_id = m.owner_id and lower(tx.value->>'txId') ~ '^[a-f0-9]{64}$'
  on conflict do nothing;
  insert into public.wallet_monitor_seen_transactions (monitor_id, tx_id)
  select m.id, tx.id from jsonb_array_elements_text(coalesce(new_transactions, '[]'::jsonb)) tx(id)
  on conflict do nothing;
  update public.wallet_monitors
  set current_report_id = coalesce(next_report, p_baseline), last_checked_at = (p_report->>'generatedAt')::timestamptz,
      last_error = null, check_lease_until = null, next_check_at = p_next
  where id = m.id;
  return changed::integer;
end;
$$;

revoke all on function public.core_signals_append_only(), public.core_signal_fault(jsonb), public.core_task_title(text, text), public.core_signal_allowance(uuid, text),
  public.core_cap_notice(uuid, text, text), public.emit_signal(uuid, text), public.open_todo(uuid, text, timestamptz, uuid),
  public.task_transition(uuid, uuid, integer, text, jsonb), public.task_comment(uuid, uuid, text),
  public.task_link_case(uuid, uuid, integer, uuid), public.task_open_case(uuid, uuid, integer, uuid, jsonb),
  public.core_inbox_badge(uuid), public.list_core_tasks(uuid, text, text, text, uuid, text, timestamptz, uuid, integer),
  public.read_core_task(uuid, uuid), public.read_case_tasks(uuid, uuid), public.read_legacy_alerts(uuid, text, uuid, integer),
  public.core_notice(uuid, text), public.core_space_notices(), public.core_monitor_change(),
  public.finish_wallet_monitor_scheduled(uuid, uuid, timestamptz, jsonb, text, jsonb, timestamptz, jsonb)
  from public, anon, authenticated;
-- core_signal_fault, core_task_title, core_cap_notice and core_inbox_badge are called inside the functions above, under the server role.
grant execute on function public.core_signal_fault(jsonb), public.core_task_title(text, text), public.core_cap_notice(uuid, text, text), public.core_inbox_badge(uuid),
  public.core_signal_allowance(uuid, text), public.emit_signal(uuid, text),
  public.open_todo(uuid, text, timestamptz, uuid), public.task_transition(uuid, uuid, integer, text, jsonb),
  public.task_comment(uuid, uuid, text), public.task_link_case(uuid, uuid, integer, uuid),
  public.task_open_case(uuid, uuid, integer, uuid, jsonb), public.list_core_tasks(uuid, text, text, text, uuid, text, timestamptz, uuid, integer),
  public.read_core_task(uuid, uuid), public.read_case_tasks(uuid, uuid), public.read_legacy_alerts(uuid, text, uuid, integer),
  public.core_notice(uuid, text), public.core_space_notices(),
  public.finish_wallet_monitor_scheduled(uuid, uuid, timestamptz, jsonb, text, jsonb, timestamptz, jsonb) to service_role;

commit;
