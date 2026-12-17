-- Wave D1a «Первое решение», migration 1 of 2: the adding one (plan.md, D1a; 02-decisions.md «Данные», «Состояния»,
-- «Исполнение», «Именованные запросы»; ADR-011, ADR-013; 00-security.md C-07, C-12, C-22, C-24, C-33, C-39, C-41).
-- New next to old: nothing here changes what the previous release reads or writes. Migration 2 (20261217070300)
-- takes away the deletion of personal list rows after the deploy; its name sorts after every adding migration of the
-- night (docs/RELEASE.ru.md).
--
-- 1. Journal: the actions of schemes, runs and personal lists, and their objects, each named by its uuid. The rows are
--    held to C1's rules: an owner row names the owner as its author, and the daily cap of 2,000 counts them too. The
--    lists of actions and objects keep every value of C1 and C2 (20261217030000) and add those of D1a.
-- 2. Budget: the daily pool 'flows' (300 runs a day; cap 0 stops every new run).
-- 3. Three tables. flow_defs: the draft of a scheme. flow_versions: the frozen text of each release, its sum, its state
--    and the personal lists it reads; the text never changes and the state moves only by the allowed transitions.
--    flow_runs: the segments of a run, append-only; the database derives the columns from the exact text.
-- 4. Functions with p_owner first. Each change writes its journal row in the same transaction (flow.*, run.decision).
-- 5. Named queries of the engine: one saved report, one personal list, the cases about a wallet. Reads only.
-- 6. Personal lists (C-41): creating, adding, expiring and archiving go through functions that write one 'list.change'
--    row each; a list that a live or requested version reads needs the fresh code; «delete» becomes an expiry mark.
-- 7. Space: the part 'flows' of 50 MiB next to C2's 'signals' of 30 MiB (00-security.md, section 8).
-- No function here is SECURITY DEFINER; the browser roles get nothing.
begin;

-- 1. Journal ----------------------------------------------------------------------------------------------------
alter table public.core_audit_log drop constraint core_audit_log_action_check;
alter table public.core_audit_log add constraint core_audit_log_action_check check (action in (
  'case.version', 'case.close', 'case.reopen', 'case.archive', 'case.restore', 'case.export',
  'evidence.backfill', 'evidence.mismatch', 'legacy.close', 'legacy.reopen',
  'task.open', 'task.start', 'task.release', 'task.close', 'task.reopen', 'task.priority', 'task.due', 'task.comment',
  'task.attach_case', 'task.open_case', 'task.acknowledge', 'signal.capped', 'monitor.change', 'legacy.alert_status', 'legacy.alert',
  'flow.request', 'flow.approve', 'flow.reject', 'flow.offline', 'flow.archive', 'flow.export', 'run.decision', 'list.change'));
alter table public.core_audit_log drop constraint core_audit_log_object_check;
alter table public.core_audit_log add constraint core_audit_log_object_check
  check (object_kind in ('case', 'evidence', 'task', 'monitor', 'flow', 'run', 'list'));
-- A scheme, a run and a list are named by their number in the form uuid::text prints it, as a case is (C1 review, F3).
alter table public.core_audit_log add constraint core_audit_log_engine_object_check check (object_kind not in ('flow', 'run', 'list')
  or object_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

-- 2. Budget -----------------------------------------------------------------------------------------------------
alter table public.core_budget drop constraint core_budget_pool_check;
alter table public.core_budget add constraint core_budget_pool_check check (pool in ('guest', 'owner', 'tron', 'flows'));

-- As in 20261217010000, plus the pool 'flows': 300 units a day by default, no subject.
create or replace function public.reserve_budget(p_pool text, p_cost integer, p_subject text default '')
returns text language plpgsql security invoker set search_path = '' as $$
declare
  today date;
  pool_cap integer;
  pool_used integer;
  network_used integer;
  networks integer;
begin
  if p_pool is null or p_pool not in ('guest', 'owner', 'flows') or p_cost is null or p_cost < 1 or p_cost > 100
    or (p_pool = 'guest' and coalesce(p_subject, '') !~ '^[0-9a-f]{64}$')
    or (p_pool in ('owner', 'flows') and coalesce(p_subject, '') <> '') then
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
  pool_cap := coalesce(pool_cap, case when p_pool = 'flows' then 300 else 2000 end);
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

-- 3. Tables -----------------------------------------------------------------------------------------------------
create table public.flow_defs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  name text not null check (char_length(name) between 1 and 120 and name !~ '[[:cntrl:]]'),
  -- The edit number: a save with an older one is refused (409), so two tabs cannot overwrite each other.
  rev integer not null default 1 check (rev > 0),
  -- The working copy as text: it may be unfinished; only a release checks it.
  draft text not null check (octet_length(draft) <= 262144),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id)
);
create unique index flow_defs_name on public.flow_defs (owner_id, lower(name)) where archived_at is null;
alter table public.flow_defs enable row level security;

create table public.flow_versions (
  flow_id uuid not null,
  n integer not null check (n between 1 and 200),
  owner_id uuid not null references auth.users(id) on delete restrict,
  -- The exact text of the release; never updated (C-22).
  body text not null check (octet_length(body) <= 262144),
  sha256 text not null constraint flow_versions_sha256_check check (sha256 = public.core_sha256(body)),
  state text not null check (state in ('requested', 'live', 'rejected', 'retired', 'archived')),
  -- One owner requests and approves: 'self', printed as «одобрено автором» (ADR-013).
  approval text check (approval = 'self'),
  -- What the server checked at the request: the counts of the checks and the names of the passed tests.
  gates jsonb not null check (jsonb_typeof(gates) = 'object' and octet_length(gates::text) <= 16384),
  -- The personal lists the version reads, resolved from their names at the request (C-41).
  lists uuid[] not null default '{}' check (cardinality(lists) <= 20),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  -- The comment of a rejection or the reason of taking a version offline.
  note text check (char_length(note) between 1 and 2000),
  retired_at timestamptz,
  primary key (flow_id, n),
  unique (owner_id, flow_id, n),
  foreign key (owner_id, flow_id) references public.flow_defs (owner_id, id) on delete restrict,
  check ((state in ('live', 'retired', 'archived')) = (approval is not null)),
  check ((state = 'requested') = (decided_at is null)),
  check (state <> 'rejected' or note is not null)
);
create unique index flow_versions_live on public.flow_versions (flow_id) where state = 'live';
create unique index flow_versions_requested on public.flow_versions (flow_id) where state = 'requested';
create index flow_versions_owner on public.flow_versions (owner_id, state);
alter table public.flow_versions enable row level security;

create table public.flow_runs (
  run_id uuid not null,
  seg integer not null check (seg between 0 and 49),
  owner_id uuid not null references auth.users(id) on delete restrict,
  flow_id uuid not null,
  n integer not null,
  -- The exact text of the segment (02-decisions.md «Исполнение»); the columns below are derived from it on insert.
  body text not null check (octet_length(body) <= 16384),
  sha256 text not null constraint flow_runs_sha256_check check (sha256 = public.core_sha256(body)),
  -- The sum of the previous segment: the sum of the last one covers the whole run.
  prev text check (prev ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('succeeded', 'failed', 'limit')),
  outcome text check (char_length(outcome) <= 120),
  quality text not null check (quality in ('complete', 'partial')),
  -- Segment 0 only: `manual:<uuid from the browser>`; a second start with the same key returns the first run.
  idem_key text check (char_length(idem_key) between 1 and 200),
  subject_keys text[] not null default '{}' check (cardinality(subject_keys) <= 10),
  created_at timestamptz not null default now(),
  primary key (run_id, seg),
  foreign key (owner_id, flow_id, n) references public.flow_versions (owner_id, flow_id, n) on delete restrict,
  check ((seg = 0) = (prev is null)),
  check ((seg = 0) = (idem_key is not null))
);
create unique index flow_runs_key on public.flow_runs (owner_id, idem_key) where idem_key is not null;
create index flow_runs_owner on public.flow_runs (owner_id, created_at desc);
create index flow_runs_flow on public.flow_runs (owner_id, flow_id, created_at desc);
create index flow_runs_subject on public.flow_runs using gin (subject_keys);
alter table public.flow_runs enable row level security;

revoke all on public.flow_defs, public.flow_versions, public.flow_runs from public, anon, authenticated, service_role;
grant select, insert on public.flow_defs, public.flow_versions, public.flow_runs to service_role;
grant update (name, rev, draft, updated_at, archived_at) on public.flow_defs to service_role;
grant update (state, approval, decided_at, note, retired_at) on public.flow_versions to service_role;

-- Personal lists keep their rows: an archived list leaves the summary and frees its name (section 6).
alter table public.wallet_named_lists add column archived_at timestamptz;
drop index public.wallet_named_lists_name;
create unique index wallet_named_lists_name on public.wallet_named_lists (owner_id, lower(trim(name))) where archived_at is null;
grant update (archived_at) on public.wallet_named_lists to service_role;
grant update (valid_until, reason) on public.wallet_named_entries to service_role;

create function public.flow_append_only() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'WC403', message = tg_table_name || ' is append-only';
end;
$$;

-- A version keeps its text, sum, gates and lists; its state moves only requested → live or rejected, live → retired,
-- retired → archived (02-decisions.md «Версия схемы и выпуск»).
create function public.flow_versions_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'WC403', message = 'flow_versions: a version is never deleted';
  end if;
  if new.flow_id is distinct from old.flow_id or new.n is distinct from old.n or new.owner_id is distinct from old.owner_id
      or new.body is distinct from old.body or new.sha256 is distinct from old.sha256 or new.gates is distinct from old.gates
      or new.lists is distinct from old.lists or new.requested_at is distinct from old.requested_at then
    raise exception using errcode = 'WC403', message = 'flow_versions: a released text does not change';
  end if;
  if not ((old.state = 'requested' and new.state in ('live', 'rejected')) or (old.state = 'live' and new.state = 'retired')
      or (old.state = 'retired' and new.state = 'archived')) then
    raise exception using errcode = 'WC409', message = 'flow_versions: transition not allowed';
  end if;
  return new;
end;
$$;
create trigger flow_versions_guard before update or delete on public.flow_versions
  for each row execute function public.flow_versions_guard();
create trigger flow_versions_no_truncate before truncate on public.flow_versions
  for each statement execute function public.flow_append_only();

-- The database derives the columns of a segment from its text, so the two cannot differ (C-22). The text must name
-- its own row and version.
create function public.flow_runs_derive() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  doc jsonb;
begin
  begin
    doc := new.body::jsonb;
  exception when others then
    raise exception using errcode = '22023', message = 'flow_runs: the body is not JSON';
  end;
  if jsonb_typeof(doc) is distinct from 'object' or doc->>'run' is distinct from new.run_id::text
      or doc->>'seg' is distinct from new.seg::text or doc->'flow'->>'id' is distinct from new.flow_id::text
      or doc->'flow'->>'n' is distinct from new.n::text then
    raise exception using errcode = '22023', message = 'flow_runs: the body does not name its row';
  end if;
  new.prev := doc->>'prev';
  new.state := doc->>'state';
  new.outcome := doc->>'outcome';
  new.quality := doc->>'quality';
  new.idem_key := case when new.seg = 0 then doc->>'key' end;
  new.subject_keys := case when jsonb_typeof(doc->'input'->'subject') = 'string' then array[doc->'input'->>'subject'] else '{}' end;
  return new;
end;
$$;
create trigger flow_runs_derive before insert on public.flow_runs
  for each row execute function public.flow_runs_derive();
create trigger flow_runs_no_change before update or delete on public.flow_runs
  for each row execute function public.flow_append_only();
create trigger flow_runs_no_truncate before truncate on public.flow_runs
  for each statement execute function public.flow_append_only();

-- 4. Schemes ----------------------------------------------------------------------------------------------------
create function public.flow_list(p_owner uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'rev', d.rev, 'archived', d.archived_at is not null,
      'updatedAt', d.updated_at,
      'live', (select jsonb_build_object('n', v.n, 'sha256', v.sha256, 'decidedAt', v.decided_at) from public.flow_versions v
        where v.flow_id = d.id and v.owner_id = p_owner and v.state = 'live'),
      'requested', (select v.n from public.flow_versions v where v.flow_id = d.id and v.owner_id = p_owner and v.state = 'requested'),
      'versions', (select count(*) from public.flow_versions v where v.flow_id = d.id and v.owner_id = p_owner))
    order by d.archived_at is not null, d.updated_at desc, d.id), '[]'::jsonb)
  from public.flow_defs d where d.owner_id = p_owner
$$;

-- One scheme with its draft and the record of every version; the text of a version is not here (flow_version).
create function public.flow_read(p_owner uuid, p_flow uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'name', d.name, 'rev', d.rev, 'draft', d.draft, 'archived', d.archived_at is not null,
    'createdAt', d.created_at, 'updatedAt', d.updated_at,
    'versions', coalesce((select jsonb_agg(jsonb_build_object('n', v.n, 'sha256', v.sha256, 'state', v.state,
        'approval', v.approval, 'gates', v.gates, 'lists', to_jsonb(v.lists), 'requestedAt', v.requested_at,
        'decidedAt', v.decided_at, 'note', v.note, 'retiredAt', v.retired_at, 'bytes', octet_length(v.body),
        'intact', v.sha256 = public.core_sha256(v.body)) order by v.n desc)
      from public.flow_versions v where v.flow_id = d.id and v.owner_id = p_owner), '[]'::jsonb))
  from public.flow_defs d where d.id = p_flow and d.owner_id = p_owner
$$;

-- The text of one version, or of the live one when p_n is null. The text is given only when it still gives its sum.
create function public.flow_version(p_owner uuid, p_flow uuid, p_n integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('flowId', v.flow_id, 'name', d.name, 'n', v.n, 'sha256', v.sha256, 'state', v.state,
    'approval', v.approval, 'lists', to_jsonb(v.lists), 'decidedAt', v.decided_at, 'intact', v.sha256 = public.core_sha256(v.body),
    'body', case when v.sha256 = public.core_sha256(v.body) then v.body end)
  from public.flow_versions v join public.flow_defs d on d.id = v.flow_id and d.owner_id = v.owner_id
  where v.owner_id = p_owner and v.flow_id = p_flow and (case when p_n is null then v.state = 'live' else v.n = p_n end)
$$;

-- Creating and saving write no journal row: a draft is a working copy (02-decisions.md, the table of functions).
create function public.flow_create(p_owner uuid, p_name text, p_draft text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  created uuid;
begin
  if p_owner is null or p_name is null or p_draft is null then
    raise exception using errcode = '22023', message = 'flow_create: missing arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  if (select count(*) from public.flow_defs d where d.owner_id = p_owner and d.archived_at is null) >= 50 then
    return jsonb_build_object('state', 'limit');
  end if;
  if exists (select 1 from public.flow_defs d where d.owner_id = p_owner and d.archived_at is null and lower(d.name) = lower(p_name)) then
    return jsonb_build_object('state', 'name_taken');
  end if;
  if not public.core_space_ok('flows', octet_length(p_draft) + 512) then
    raise exception using errcode = 'WC416', message = 'flows_storage_limit';
  end if;
  insert into public.flow_defs (owner_id, name, draft) values (p_owner, p_name, p_draft) returning id into created;
  return jsonb_build_object('state', 'saved', 'id', created, 'rev', 1);
end;
$$;

create function public.flow_save_draft(p_owner uuid, p_flow uuid, p_rev integer, p_name text, p_draft text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  d public.flow_defs%rowtype;
begin
  if p_owner is null or p_flow is null or p_rev is null or p_name is null or p_draft is null then
    raise exception using errcode = '22023', message = 'flow_save_draft: missing arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  select * into d from public.flow_defs f where f.id = p_flow and f.owner_id = p_owner for update;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if d.archived_at is not null then return jsonb_build_object('state', 'archived'); end if;
  if d.rev <> p_rev then return jsonb_build_object('state', 'conflict', 'rev', d.rev); end if;
  if lower(p_name) <> lower(d.name) and exists (select 1 from public.flow_defs f
      where f.owner_id = p_owner and f.archived_at is null and lower(f.name) = lower(p_name)) then
    return jsonb_build_object('state', 'name_taken');
  end if;
  if octet_length(p_draft) > octet_length(d.draft) and not public.core_space_ok('flows', octet_length(p_draft) - octet_length(d.draft)) then
    raise exception using errcode = 'WC416', message = 'flows_storage_limit';
  end if;
  update public.flow_defs f set name = p_name, draft = p_draft, rev = d.rev + 1, updated_at = now() where f.id = p_flow;
  return jsonb_build_object('state', 'saved', 'rev', d.rev + 1);
end;
$$;

-- Freezes the draft of edit p_rev as the next version (C-22). The server ran the release checks on exactly that text;
-- p_lists names the personal lists it reads, and each must exist and not be archived (C-41).
create function public.flow_request_release(p_owner uuid, p_flow uuid, p_rev integer, p_gates jsonb, p_lists jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  d public.flow_defs%rowtype;
  next_n integer;
  ids uuid[];
  missing jsonb;
  written public.flow_versions%rowtype;
begin
  if p_owner is null or p_flow is null or p_rev is null or jsonb_typeof(p_gates) is distinct from 'object'
      or jsonb_typeof(p_lists) is distinct from 'array' or jsonb_array_length(p_lists) > 20 then
    raise exception using errcode = '22023', message = 'flow_request_release: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  select * into d from public.flow_defs f where f.id = p_flow and f.owner_id = p_owner for update;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if d.archived_at is not null then return jsonb_build_object('state', 'archived'); end if;
  if d.rev <> p_rev then return jsonb_build_object('state', 'conflict', 'rev', d.rev); end if;
  if exists (select 1 from public.flow_versions v where v.flow_id = p_flow and v.state = 'requested') then
    return jsonb_build_object('state', 'pending');
  end if;
  select coalesce(max(v.n), 0) + 1 into next_n from public.flow_versions v where v.flow_id = p_flow;
  if next_n > 200 then return jsonb_build_object('state', 'limit'); end if;
  select coalesce(jsonb_agg(wanted.name order by wanted.name), '[]'::jsonb) into missing
    from (select distinct x.value as name from jsonb_array_elements_text(p_lists) x) wanted
    where not exists (select 1 from public.wallet_named_lists l where l.owner_id = p_owner and l.archived_at is null
      and lower(trim(l.name)) = lower(trim(wanted.name)));
  if jsonb_array_length(missing) > 0 then
    return jsonb_build_object('state', 'list_missing', 'names', missing);
  end if;
  select coalesce(array_agg(distinct l.id order by l.id), '{}') into ids from public.wallet_named_lists l
    where l.owner_id = p_owner and l.archived_at is null
      and lower(trim(l.name)) in (select lower(trim(x.value)) from jsonb_array_elements_text(p_lists) x);
  if not public.core_space_ok('flows', octet_length(d.draft) + 1024) then
    raise exception using errcode = 'WC416', message = 'flows_storage_limit';
  end if;
  insert into public.flow_versions (flow_id, n, owner_id, body, sha256, state, gates, lists)
    values (p_flow, next_n, p_owner, d.draft, public.core_sha256(d.draft), 'requested', p_gates, ids)
    returning * into written;
  perform public.core_audit(p_owner, 'owner', 'flow.request', 'flow', p_flow::text,
    jsonb_build_object('n', next_n, 'sha256', written.sha256, 'lists', to_jsonb(ids)));
  return jsonb_build_object('state', 'requested', 'n', next_n, 'sha256', written.sha256, 'lists', to_jsonb(ids));
end;
$$;

-- A comment of a rejection or a reason of taking a version offline: 1 to 2,000 characters without the white space around
-- them, at most 6,000 bytes, no control character but the line feed, so its journal row stays within 8 KiB (as
-- transition_case after the security review of C1, F8).
create function public.flow_reason_fits(p_text text) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select p_text is not null and pg_catalog.char_length(pg_catalog.btrim(p_text)) between 1 and 2000
    and pg_catalog.octet_length(p_text) <= 6000 and p_text !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f]';
$$;

-- Approve: the requested version becomes live at once and the live one retires; approval 'self'. Reject: a comment is
-- required. A version whose personal list was archived since the request is not approved.
create function public.flow_decide(p_owner uuid, p_flow uuid, p_n integer, p_decision text, p_note text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v public.flow_versions%rowtype;
  replaced integer;
begin
  if p_owner is null or p_flow is null or p_n is null or p_decision is null or p_decision not in ('approve', 'reject')
      or (p_decision = 'reject' and not public.flow_reason_fits(p_note)) then
    raise exception using errcode = '22023', message = 'flow_decide: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  select * into v from public.flow_versions x where x.flow_id = p_flow and x.n = p_n and x.owner_id = p_owner for update;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if v.state <> 'requested' then return jsonb_build_object('state', 'not_requested', 'current', v.state); end if;
  if p_decision = 'reject' then
    update public.flow_versions x set state = 'rejected', decided_at = now(), note = trim(p_note)
      where x.flow_id = p_flow and x.n = p_n;
    perform public.core_audit(p_owner, 'owner', 'flow.reject', 'flow', p_flow::text,
      jsonb_build_object('n', p_n, 'sha256', v.sha256, 'note', trim(p_note)));
    return jsonb_build_object('state', 'rejected', 'n', p_n);
  end if;
  if (select count(*) from public.wallet_named_lists l where l.owner_id = p_owner and l.archived_at is null and l.id = any(v.lists))
      <> cardinality(v.lists) then
    return jsonb_build_object('state', 'list_missing');
  end if;
  update public.flow_versions x set state = 'retired', retired_at = now()
    where x.flow_id = p_flow and x.state = 'live' returning x.n into replaced;
  update public.flow_versions x set state = 'live', approval = 'self', decided_at = now()
    where x.flow_id = p_flow and x.n = p_n;
  perform public.core_audit(p_owner, 'owner', 'flow.approve', 'flow', p_flow::text,
    jsonb_strip_nulls(jsonb_build_object('n', p_n, 'sha256', v.sha256, 'approval', 'self', 'replaced', replaced)));
  return jsonb_strip_nulls(jsonb_build_object('state', 'live', 'n', p_n, 'approval', 'self', 'replaced', replaced));
end;
$$;

-- Taking a scheme offline needs no code (a stop must not wait) but needs a reason.
create function public.flow_take_offline(p_owner uuid, p_flow uuid, p_reason text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v public.flow_versions%rowtype;
begin
  if p_owner is null or p_flow is null or not public.flow_reason_fits(p_reason) then
    raise exception using errcode = '22023', message = 'flow_take_offline: a reason is required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  select * into v from public.flow_versions x where x.flow_id = p_flow and x.owner_id = p_owner and x.state = 'live' for update;
  if not found then
    return jsonb_build_object('state', case when exists (select 1 from public.flow_defs d where d.id = p_flow and d.owner_id = p_owner)
      then 'not_live' else 'not_found' end);
  end if;
  update public.flow_versions x set state = 'retired', retired_at = now(), note = trim(p_reason) where x.flow_id = p_flow and x.n = v.n;
  perform public.core_audit(p_owner, 'owner', 'flow.offline', 'flow', p_flow::text,
    jsonb_build_object('n', v.n, 'sha256', v.sha256, 'reason', trim(p_reason)));
  return jsonb_build_object('state', 'retired', 'n', v.n);
end;
$$;

-- Archive: only a scheme with no live and no requested version. Its retired versions become archived; nothing is removed.
create function public.flow_archive(p_owner uuid, p_flow uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  d public.flow_defs%rowtype;
  moved integer;
begin
  if p_owner is null or p_flow is null then
    raise exception using errcode = '22023', message = 'flow_archive: missing arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  select * into d from public.flow_defs f where f.id = p_flow and f.owner_id = p_owner for update;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if d.archived_at is not null then return jsonb_build_object('state', 'archived'); end if;
  if exists (select 1 from public.flow_versions v where v.flow_id = p_flow and v.state = 'live') then
    return jsonb_build_object('state', 'live');
  end if;
  if exists (select 1 from public.flow_versions v where v.flow_id = p_flow and v.state = 'requested') then
    return jsonb_build_object('state', 'pending');
  end if;
  update public.flow_versions v set state = 'archived' where v.flow_id = p_flow and v.state = 'retired';
  get diagnostics moved = row_count;
  update public.flow_defs f set archived_at = now(), updated_at = now() where f.id = p_flow;
  perform public.core_audit(p_owner, 'owner', 'flow.archive', 'flow', p_flow::text, jsonb_build_object('versions', moved));
  return jsonb_build_object('state', 'archived', 'versions', moved);
end;
$$;

-- One row per export of a version (C-23), written after the file is built, as log_case_export: 'flow.export' with the
-- sum of the file given out when the version's text still gives its stored sum; otherwise 'evidence.mismatch', and the
-- file is not given out (p_files may then be null: a text that does not give its sum is not built into a file).
create function public.flow_log_export(p_owner uuid, p_flow uuid, p_n integer, p_files jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v public.flow_versions%rowtype;
  computed text;
begin
  if p_owner is null or p_flow is null or p_n is null then
    raise exception using errcode = '22023', message = 'flow_log_export: missing arguments';
  end if;
  select * into v from public.flow_versions x where x.owner_id = p_owner and x.flow_id = p_flow and x.n = p_n;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  computed := public.core_sha256(v.body);
  if computed <> v.sha256 then
    perform public.core_audit(p_owner, 'owner', 'evidence.mismatch', 'flow', p_flow::text,
      jsonb_build_object('n', v.n, 'sha256', v.sha256, 'computed', computed));
    return jsonb_build_object('state', 'mismatch', 'n', v.n, 'sha256', v.sha256);
  end if;
  if jsonb_typeof(p_files) is distinct from 'object'
      or (select array_agg(k order by k) from jsonb_object_keys(p_files) k) is distinct from array['fileSha256']
      or jsonb_typeof(p_files->'fileSha256') is distinct from 'string' or coalesce(p_files->>'fileSha256', '') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'flow_log_export: invalid file sum';
  end if;
  perform public.core_audit(p_owner, 'owner', 'flow.export', 'flow', p_flow::text,
    jsonb_build_object('n', v.n, 'sha256', v.sha256) || p_files);
  return jsonb_build_object('state', 'ok', 'n', v.n, 'sha256', v.sha256);
end;
$$;

-- Runs -----------------------------------------------------------------------------------------------------------
-- Writes one segment (ADR-011). The same (run, seg) or the same key returns the first row and does nothing else (C-24).
-- D1a writes only segment 0 of a manual run: a run with a wait, and actions, come with D1b, so a body with `actions` is
-- refused here. The terminal segment writes the journal row 'run.decision' with the sum that covers the whole run.
create function public.flow_commit_segment(p_owner uuid, p_run uuid, p_seg integer, p_flow uuid, p_n integer, p_body text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  doc jsonb;
  v public.flow_versions%rowtype;
  first_row public.flow_runs%rowtype;
  written public.flow_runs%rowtype;
  known constant text[] := array['v', 'run', 'seg', 'key', 'prev', 'flow', 'input', 'at', 'state', 'outcome', 'quality',
    'fault', 'path', 'trace', 'rows', 'doc', 'fields'];
begin
  if p_owner is null or p_run is null or p_seg is null or p_flow is null or p_n is null or p_body is null then
    raise exception using errcode = '22023', message = 'flow_commit_segment: missing arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  select * into first_row from public.flow_runs r where r.run_id = p_run and r.seg = p_seg;
  if found then
    if first_row.owner_id <> p_owner then return jsonb_build_object('state', 'not_found'); end if;
    return jsonb_build_object('state', 'exists', 'run', first_row.run_id, 'seg', first_row.seg, 'sha256', first_row.sha256);
  end if;
  begin
    doc := p_body::jsonb;
  exception when others then
    return jsonb_build_object('state', 'invalid', 'reason', 'json');
  end;
  if jsonb_typeof(doc) is distinct from 'object' then return jsonb_build_object('state', 'invalid', 'reason', 'json'); end if;
  if p_seg = 0 and jsonb_typeof(doc->'key') = 'string' then
    select * into first_row from public.flow_runs r where r.owner_id = p_owner and r.idem_key = doc->>'key';
    if found then
      return jsonb_build_object('state', 'exists', 'run', first_row.run_id, 'seg', first_row.seg, 'sha256', first_row.sha256);
    end if;
  end if;
  if doc ? 'actions' then return jsonb_build_object('state', 'invalid', 'reason', 'actions'); end if;
  if exists (select 1 from jsonb_object_keys(doc) k where k <> all(known)) then
    return jsonb_build_object('state', 'invalid', 'reason', 'fields');
  end if;
  if p_seg <> 0 then return jsonb_build_object('state', 'invalid', 'reason', 'segment'); end if;
  if doc->>'v' is distinct from '1' or doc->>'run' is distinct from p_run::text or doc->>'seg' is distinct from p_seg::text
      or doc->'flow'->>'id' is distinct from p_flow::text or doc->'flow'->>'n' is distinct from p_n::text
      or coalesce(doc->>'key', '') !~ '^manual:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(doc->'prev') is distinct from 'null'
      or doc->>'state' is null or doc->>'state' not in ('succeeded', 'failed', 'limit')
      or doc->>'quality' is null or doc->>'quality' not in ('complete', 'partial') then
    return jsonb_build_object('state', 'invalid', 'reason', 'body');
  end if;
  select * into v from public.flow_versions x where x.flow_id = p_flow and x.n = p_n and x.owner_id = p_owner;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if v.sha256 <> public.core_sha256(v.body) then
    perform public.core_audit(p_owner, 'owner', 'evidence.mismatch', 'flow', p_flow::text,
      jsonb_build_object('n', v.n, 'sha256', v.sha256, 'computed', public.core_sha256(v.body)));
    return jsonb_build_object('state', 'mismatch');
  end if;
  if doc->'flow'->>'sha256' is distinct from v.sha256 then return jsonb_build_object('state', 'invalid', 'reason', 'version'); end if;
  if v.state <> 'live' then return jsonb_build_object('state', 'not_live'); end if;
  if not public.core_space_ok('flows', octet_length(p_body) + 1024) then
    raise exception using errcode = 'WC416', message = 'flows_storage_limit';
  end if;
  insert into public.flow_runs (run_id, seg, owner_id, flow_id, n, body, sha256)
    values (p_run, p_seg, p_owner, p_flow, p_n, p_body, public.core_sha256(p_body)) returning * into written;
  perform public.core_audit(p_owner, 'owner', 'run.decision', 'run', p_run::text, jsonb_strip_nulls(jsonb_build_object(
    'flow', p_flow, 'n', p_n, 'versionSha256', v.sha256, 'seg', p_seg, 'sha256', written.sha256, 'state', written.state,
    'outcome', written.outcome, 'quality', written.quality)));
  return jsonb_build_object('state', 'saved', 'run', p_run, 'seg', p_seg, 'sha256', written.sha256);
end;
$$;

-- A run with every check (C-22; engine test 24): each segment's text gives its sum and names its row, each segment links
-- to the previous sum, the version's text gives its sum and is the one the segments name, and the journal row of the
-- decision names the sum of the last segment. `intact` is false when any of these does not hold.
create function public.flow_run_read(p_owner uuid, p_run uuid, p_with_version boolean) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r public.flow_runs%rowtype;
  v public.flow_versions%rowtype;
  doc jsonb;
  segments jsonb := '[]'::jsonb;
  expected integer := 0;
  last_sha text;
  holds boolean;
  all_hold boolean := true;
  version_holds boolean;
  decision jsonb;
  decision_seq bigint;
begin
  select * into r from public.flow_runs x where x.run_id = p_run and x.owner_id = p_owner and x.seg = 0;
  if not found then return null; end if;
  select * into v from public.flow_versions x where x.flow_id = r.flow_id and x.n = r.n and x.owner_id = p_owner;
  version_holds := v.sha256 = public.core_sha256(v.body);
  for r in select * from public.flow_runs x where x.run_id = p_run and x.owner_id = p_owner order by x.seg loop
    begin
      doc := r.body::jsonb;
    exception when others then
      doc := null;
    end;
    holds := r.seg = expected and r.sha256 = public.core_sha256(r.body) and r.prev is not distinct from last_sha
      and r.flow_id = v.flow_id and r.n = v.n and doc is not null and doc->>'run' = p_run::text and doc->>'seg' = r.seg::text
      and doc->'flow'->>'sha256' is not distinct from v.sha256;
    all_hold := all_hold and coalesce(holds, false);
    segments := segments || jsonb_build_array(jsonb_build_object('seg', r.seg, 'sha256', r.sha256, 'prev', r.prev,
      'body', r.body, 'createdAt', r.created_at, 'intact', coalesce(holds, false)));
    last_sha := r.sha256;
    expected := expected + 1;
  end loop;
  select l.detail::jsonb, l.seq into decision, decision_seq from public.core_audit_log l
    where l.owner_id = p_owner and l.object_kind = 'run' and l.object_id = p_run::text and l.action = 'run.decision'
    order by l.seq desc limit 1;
  return jsonb_build_object('run', p_run, 'segments', segments, 'sha256', last_sha,
    'flow', jsonb_build_object('id', v.flow_id, 'name', (select d.name from public.flow_defs d where d.id = v.flow_id),
      'n', v.n, 'sha256', v.sha256, 'state', v.state, 'approval', v.approval, 'intact', version_holds,
      'body', case when p_with_version and version_holds then v.body end),
    'journal', case when decision is null then null else jsonb_build_object('seq', decision_seq, 'sha256', decision->>'sha256') end,
    'intact', all_hold and coalesce(version_holds, false) and decision is not null and decision->>'sha256' = last_sha);
end;
$$;

-- Runs of the owner, newest first, 50 a page; p_flow narrows to one scheme.
create function public.flow_run_list(p_owner uuid, p_flow uuid, p_before timestamptz, p_limit integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('run', page.run_id, 'flowId', page.flow_id, 'flowName', page.name, 'n', page.n,
      'state', page.state, 'outcome', page.outcome, 'quality', page.quality, 'subject', page.subject_keys[1],
      'createdAt', page.created_at) order by page.created_at desc, page.run_id), '[]'::jsonb)
  from (
    select r.run_id, r.flow_id, d.name, r.n, last.state, last.outcome, last.quality, r.subject_keys, r.created_at
    from public.flow_runs r
    join public.flow_defs d on d.id = r.flow_id and d.owner_id = r.owner_id
    cross join lateral (select l.state, l.outcome, l.quality from public.flow_runs l
      where l.run_id = r.run_id and l.owner_id = r.owner_id order by l.seg desc limit 1) last
    where r.owner_id = p_owner and r.seg = 0 and (p_flow is null or r.flow_id = p_flow)
      and (p_before is null or r.created_at < p_before)
    order by r.created_at desc, r.run_id
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
  ) page
$$;

-- 5. Named queries (02-decisions.md «Именованные запросы») -------------------------------------------------------
-- One saved report of the owner: what a run starts from and what report.summary answers. `sha256` is the stored sum.
create function public.flow_report(p_owner uuid, p_report uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'chain', r.chain, 'address', r.address, 'sha256', r.stored_sha256,
    'score', r.report->>'score', 'verdict', r.report->>'verdict', 'level', r.report->>'level',
    'flagCodes', coalesce((select jsonb_agg(distinct f->>'code') from jsonb_array_elements(
      case when jsonb_typeof(r.report->'flags') = 'array' then r.report->'flags' else '[]'::jsonb end) f
      where jsonb_typeof(f->'code') = 'string'), '[]'::jsonb),
    'highFlags', (select count(*) from jsonb_array_elements(
      case when jsonb_typeof(r.report->'flags') = 'array' then r.report->'flags' else '[]'::jsonb end) f where f->>'severity' = 'high'),
    'counterparties', case when jsonb_typeof(r.report->'counterparties') = 'array' then jsonb_array_length(r.report->'counterparties') end,
    'coverage', case when r.report->'complete' = 'true'::jsonb then 'complete' else 'partial' end,
    'generatedAt', r.report->>'generatedAt')
  from public.wallet_reports r where r.id = p_report and r.owner_id = p_owner
$$;

-- list.contains: hit, list and entry, nothing else (C-33). A released version reads only the lists it pinned
-- (p_lists); a dry run of a draft passes null and reads the owner's lists by name. An archived or unknown list
-- answers null, which the run records as an unknown answer.
create function public.flow_list_contains(p_owner uuid, p_lists uuid[], p_name text, p_chain text, p_address text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('hit', e.id is not null, 'listId', l.id, 'entryId', e.id))
  from public.wallet_named_lists l
  left join lateral (select x.id from public.wallet_named_entries x
    where x.list_id = l.id and x.owner_id = p_owner and x.kind = 'wallet_address' and x.chain = p_chain and x.value = p_address
      and (x.valid_until is null or x.valid_until >= (now() at time zone 'UTC')::date) limit 1) e on true
  where l.owner_id = p_owner and l.archived_at is null and lower(trim(l.name)) = lower(trim(p_name))
    and (p_lists is null or l.id = any(p_lists))
  limit 1
$$;

-- subject.history: the cases whose saved versions name the wallet as a checked address (wallet_address_mentions,
-- maintained by the case versions) with the header of C1. It answers whether one of them is open, never which: a run
-- keeps its answer in its segment text, and a case package carries that text, so no id or time of another case may be
-- in it (night rule; D1a review, F1). A page that wants to link the open case looks it up when it is read.
create function public.flow_subject_history(p_owner uuid, p_chain text, p_address text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with named as (
    select distinct m.source_id as case_id from public.wallet_address_mentions m
    where m.owner_id = p_owner and m.chain = p_chain and m.address = p_address and m.source_type = 'case' and m.role = 'checked'
  ), cases as (
    select c.id, c.status, c.disposition, c.archived, c.updated_at from public.wallet_cases c join named on named.case_id = c.id
    where c.owner_id = p_owner
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'openCase', exists (select 1 from cases c where c.status = 'in_work' and not c.archived),
    'closedCases', (select count(*) from cases c where c.status = 'closed'),
    'lastDisposition', (select c.disposition from cases c where c.status = 'closed' order by c.updated_at desc, c.id limit 1)))
$$;

-- The entries a run named, for the owner's own run page only: the list's name, when the entry was added and its expiry
-- mark. A run and an export never hold these (C-33).
create function public.flow_named_entries(p_owner uuid, p_entries uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('entryId', e.id, 'listName', l.name, 'addedAt', e.created_at,
      'validUntil', e.valid_until) order by e.created_at, e.id), '[]'::jsonb)
  from public.wallet_named_entries e join public.wallet_named_lists l on l.id = e.list_id and l.owner_id = e.owner_id
  where e.owner_id = p_owner and e.id = any(p_entries)
$$;

-- 6. Personal lists (C-41) --------------------------------------------------------------------------------------

-- Whether a version reads the list, live or waiting for approval: then every write to it needs the fresh code. An
-- approval makes the entries of a requested version live inputs at once, so they took the code before it (review F3).
create function public.wallet_named_live(p_owner uuid, p_list uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.flow_versions v where v.owner_id = p_owner and v.state in ('requested', 'live') and p_list = any(v.lists))
$$;

-- An archived list leaves the summary and its name is free again; an entry past its expiry mark is not counted.
create or replace function public.wallet_named_list_summary(p_owner uuid)
returns table (id uuid, name text, category text, entries bigint)
language sql stable security invoker set search_path = '' as $$
  select l.id, l.name, l.category,
    count(e.id) filter (where e.valid_until is null or e.valid_until >= (now() at time zone 'UTC')::date)
  from public.wallet_named_lists l left join public.wallet_named_entries e on e.list_id = l.id
  where l.owner_id = p_owner and l.archived_at is null group by l.id order by l.created_at, l.id;
$$;

create function public.wallet_named_create(p_owner uuid, p_name text, p_category text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  created uuid;
begin
  if p_owner is null or p_name is null or char_length(trim(p_name)) not between 1 and 80 or p_category is null then
    raise exception using errcode = '22023', message = 'wallet_named_create: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  if exists (select 1 from public.wallet_named_lists l where l.owner_id = p_owner and l.archived_at is null
      and lower(trim(l.name)) = lower(trim(p_name))) then
    return jsonb_build_object('state', 'name_taken');
  end if;
  insert into public.wallet_named_lists (owner_id, name, category) values (p_owner, trim(p_name), p_category) returning id into created;
  perform public.core_audit(p_owner, 'owner', 'list.change', 'list', created::text, jsonb_build_object('op', 'create'));
  return jsonb_build_object('state', 'saved', 'id', created);
end;
$$;

-- Adds rows; a row whose expiry mark has passed comes back with the new reason and date. Answers the number of rows
-- added or brought back, -1 for an unknown or archived list, -2 when a live version reads the list and the session has
-- no fresh code. One 'list.change' row with the count, never the addresses (C-33).
create function public.wallet_named_insert(p_owner uuid, p_list uuid, p_rows jsonb, p_fresh boolean) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  added integer;
begin
  if p_owner is null or p_list is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'wallet_named_insert: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  perform 1 from public.wallet_named_lists l where l.id = p_list and l.owner_id = p_owner and l.archived_at is null for key share;
  if not found then return -1; end if;
  if public.wallet_named_live(p_owner, p_list) and p_fresh is not true then return -2; end if;
  insert into public.wallet_named_entries as e (owner_id, list_id, kind, value, chain, reason, valid_until)
    select p_owner, p_list, r.kind, r.value, r.chain, r.reason, r.valid_until
    from jsonb_to_recordset(p_rows) r(kind text, value text, chain text, reason text, valid_until date)
    on conflict (list_id, kind, value) do update set reason = excluded.reason, valid_until = excluded.valid_until
      where e.valid_until is not null and e.valid_until < (now() at time zone 'UTC')::date;
  get diagnostics added = row_count;
  if added > 0 then
    perform public.core_audit(p_owner, 'owner', 'list.change', 'list', p_list::text, jsonb_build_object('op', 'add', 'entries', added));
  end if;
  return added;
end;
$$;

-- «Remove» an entry: its expiry mark becomes yesterday (UTC). The row stays, so a run that named it still does.
create function public.wallet_named_expire(p_owner uuid, p_list uuid, p_entry uuid, p_fresh boolean) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  yesterday date := (now() at time zone 'UTC')::date - 1;
begin
  if p_owner is null or p_list is null or p_entry is null then
    raise exception using errcode = '22023', message = 'wallet_named_expire: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  perform 1 from public.wallet_named_entries e join public.wallet_named_lists l on l.id = e.list_id
    where e.id = p_entry and e.list_id = p_list and e.owner_id = p_owner and l.archived_at is null for update of e;
  if not found then return 'not_found'; end if;
  if public.wallet_named_live(p_owner, p_list) and p_fresh is not true then return 'fresh_required'; end if;
  update public.wallet_named_entries e set valid_until = yesterday
    where e.id = p_entry and (e.valid_until is null or e.valid_until > yesterday);
  if found then
    perform public.core_audit(p_owner, 'owner', 'list.change', 'list', p_list::text, jsonb_build_object('op', 'expire', 'entry', p_entry));
  end if;
  return 'saved';
end;
$$;

-- «Delete» a list: it is archived and every entry gets the expiry mark. Nothing is removed.
create function public.wallet_named_archive(p_owner uuid, p_list uuid, p_fresh boolean) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  yesterday date := (now() at time zone 'UTC')::date - 1;
  marked integer;
begin
  if p_owner is null or p_list is null then
    raise exception using errcode = '22023', message = 'wallet_named_archive: invalid arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('flows:' || p_owner::text, 0));
  perform 1 from public.wallet_named_lists l where l.id = p_list and l.owner_id = p_owner and l.archived_at is null for update;
  if not found then return 'not_found'; end if;
  if public.wallet_named_live(p_owner, p_list) and p_fresh is not true then return 'fresh_required'; end if;
  update public.wallet_named_entries e set valid_until = yesterday
    where e.list_id = p_list and e.owner_id = p_owner and (e.valid_until is null or e.valid_until > yesterday);
  get diagnostics marked = row_count;
  update public.wallet_named_lists l set archived_at = now() where l.id = p_list;
  perform public.core_audit(p_owner, 'owner', 'list.change', 'list', p_list::text, jsonb_build_object('op', 'archive', 'entries', marked));
  return 'saved';
end;
$$;

-- 7. Space ------------------------------------------------------------------------------------------------------
-- The part 'flows' of 50 MiB: drafts, versions and runs. Every other part, 'signals' included, as in 20261217030000.
create or replace function public.core_space_caps() returns table(part text, cap bigint)
language sql stable security invoker set search_path = '' as $$
  values ('database', 400::bigint * 1048576), ('reserve', 450::bigint * 1048576), ('guest_copies', 60::bigint * 1048576),
    ('cases', 100::bigint * 1048576), ('cases_day', 20::bigint * 1048576), ('audit', 20::bigint * 1048576),
    ('signals', 30::bigint * 1048576), ('flows', 50::bigint * 1048576), ('other', 60::bigint * 1048576)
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
        when 'flow_defs' then 'flows'
        when 'flow_versions' then 'flows'
        when 'flow_runs' then 'flows'
        else 'other' end as part,
      pg_catalog.pg_total_relation_size(c.oid) as bytes
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    union all
    select 'database', pg_catalog.pg_database_size(pg_catalog.current_database())
  )
  select p.part, sum(p.bytes)::bigint, caps.cap,
    case p.part
      when 'cases' then (select coalesce(sum(pg_catalog.pg_column_size(v.document)), 0)::bigint
        from public.wallet_case_versions v where v.created_at > now() - interval '30 days')
      when 'signals' then (select coalesce(sum(pg_catalog.octet_length(s.body)), 0)::bigint
        from public.core_signals s where s.received_at > now() - interval '30 days')
      when 'flows' then (select coalesce(sum(octet_length(r.body)), 0)::bigint
        from public.flow_runs r where r.created_at > now() - interval '30 days')
        + (select coalesce(sum(octet_length(v.body)), 0)::bigint
        from public.flow_versions v where v.requested_at > now() - interval '30 days') end
  from parts p join public.core_space_caps() caps on caps.part = p.part
  group by p.part, caps.cap;
$$;

-- 'cases', 'signals' and 'flows': the part and the 400 MiB mark. 'reserve': the whole database stays under 450 MiB with p_added more.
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
  if p_part is null or p_part not in ('cases', 'signals', 'flows') then
    raise exception using errcode = '22023', message = 'core_space_ok: unknown part';
  end if;
  select bool_and(s.bytes + greatest(coalesce(p_added, 0), 0) <= s.cap) into fits
    from public.core_space() s where s.part in ('database', p_part);
  return coalesce(fits, false);
end;
$$;

revoke all on function public.flow_append_only(), public.flow_versions_guard(), public.flow_runs_derive(),
  public.flow_list(uuid), public.flow_read(uuid, uuid), public.flow_version(uuid, uuid, integer),
  public.flow_create(uuid, text, text), public.flow_save_draft(uuid, uuid, integer, text, text),
  public.flow_request_release(uuid, uuid, integer, jsonb, jsonb), public.flow_reason_fits(text), public.flow_decide(uuid, uuid, integer, text, text),
  public.flow_take_offline(uuid, uuid, text), public.flow_archive(uuid, uuid), public.flow_log_export(uuid, uuid, integer, jsonb),
  public.flow_commit_segment(uuid, uuid, integer, uuid, integer, text), public.flow_run_read(uuid, uuid, boolean),
  public.flow_run_list(uuid, uuid, timestamptz, integer), public.flow_report(uuid, uuid),
  public.flow_list_contains(uuid, uuid[], text, text, text), public.flow_subject_history(uuid, text, text),
  public.flow_named_entries(uuid, uuid[]), public.wallet_named_live(uuid, uuid), public.wallet_named_create(uuid, text, text),
  public.wallet_named_insert(uuid, uuid, jsonb, boolean), public.wallet_named_expire(uuid, uuid, uuid, boolean),
  public.wallet_named_archive(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.flow_append_only(), public.flow_versions_guard(), public.flow_runs_derive() from service_role;
grant execute on function public.flow_list(uuid), public.flow_read(uuid, uuid), public.flow_version(uuid, uuid, integer),
  public.flow_create(uuid, text, text), public.flow_save_draft(uuid, uuid, integer, text, text),
  public.flow_request_release(uuid, uuid, integer, jsonb, jsonb), public.flow_reason_fits(text), public.flow_decide(uuid, uuid, integer, text, text),
  public.flow_take_offline(uuid, uuid, text), public.flow_archive(uuid, uuid), public.flow_log_export(uuid, uuid, integer, jsonb),
  public.flow_commit_segment(uuid, uuid, integer, uuid, integer, text), public.flow_run_read(uuid, uuid, boolean),
  public.flow_run_list(uuid, uuid, timestamptz, integer), public.flow_report(uuid, uuid),
  public.flow_list_contains(uuid, uuid[], text, text, text), public.flow_subject_history(uuid, text, text),
  public.flow_named_entries(uuid, uuid[]), public.wallet_named_live(uuid, uuid), public.wallet_named_create(uuid, text, text),
  public.wallet_named_insert(uuid, uuid, jsonb, boolean), public.wallet_named_expire(uuid, uuid, uuid, boolean),
  public.wallet_named_archive(uuid, uuid, boolean) to service_role;

commit;
