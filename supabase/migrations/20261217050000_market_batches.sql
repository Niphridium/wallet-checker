-- Wave MS1 «Импорт и входящие» (plan.md, MS1; 03-market.md, «Таблица market_batches»; ADR-020…024): the program «Рынок»
-- keeps the exact text of an uploaded file as one batch and hands every selected situation to emit_signal (C2), so
-- «Входящие» gets one triage task per pair and UTC day.
--
-- 1. market_batches: append-only; the exact text of the file and its sum, which the table checks (C-22); the columns of
--    the header; the sum of every line, so a line read later is compared with the line that was imported.
-- 2. import_market_batch: one transaction under the owner's lock (C-12). The same sum again answers `exists` and writes
--    nothing. Before its first write it works out what the file would take: the part «market» (C-39), 5 batches a UTC
--    day, step 1 of emit_signal for every envelope, the part «signals», the day's allowance of new tasks (C-38) and the
--    day's journal. A file that does not fit is refused before anything is written, so a refused attempt leaves no row,
--    not even a dead one that the parts would measure (security review of MS1, M-1). Then the batch, emit_signal for
--    every envelope and one journal row `market.import`; a `capped` answer that comes all the same (another writer in
--    between) rolls all of it back (market test 13).
-- 3. list_market_batches: 30 headers a page. read_market_item: one exact line with its sum computed again; a difference
--    is answered and written to the journal as `evidence.mismatch`, a row of the site (market test 17). A full journal
--    does not stop the read (security review of MS1, L-3).
-- 4. The kind `market.situation` (contract §6; core/kinds/market.ts): core_signal_fault keeps the radar's checks under
--    the name core_signal_fault_monitor, its body unchanged, and sends a market envelope to core_signal_fault_market.
-- 5. Lists of C1, C2 and D1a that this wave extends, written as their union with the new value: the actions and objects
--    of the journal, the kinds of core_signals, and the part «market» of 40 MiB in core_space_caps, core_space and
--    core_space_ok. D1a's check core_audit_log_engine_object_check stays as it is; 20261217010000, 20261217020000,
--    20261217030000 and 20261217040000 stay as they are.
-- No function here is SECURITY DEFINER; the browser roles get nothing (C-07). The functions of this file name no table
-- of Relay's flows or of the money trace (05-app.md, «Где что лежит»).
begin;

-- The journal learns the import of a batch and the batch as an object; a batch row names it by its number. The lists
-- keep every value of C1, C2 and D1a (20261217040000) and add 'market.import' and 'batch'.
alter table public.core_audit_log drop constraint core_audit_log_action_check;
alter table public.core_audit_log add constraint core_audit_log_action_check check (action in (
  'case.version', 'case.close', 'case.reopen', 'case.archive', 'case.restore', 'case.export',
  'evidence.backfill', 'evidence.mismatch', 'legacy.close', 'legacy.reopen',
  'task.open', 'task.start', 'task.release', 'task.close', 'task.reopen', 'task.priority', 'task.due', 'task.comment',
  'task.attach_case', 'task.open_case', 'task.acknowledge', 'signal.capped', 'monitor.change', 'legacy.alert_status', 'legacy.alert',
  'flow.request', 'flow.approve', 'flow.reject', 'flow.offline', 'flow.archive', 'flow.export', 'run.decision', 'list.change',
  'market.import'));
alter table public.core_audit_log drop constraint core_audit_log_object_check;
alter table public.core_audit_log add constraint core_audit_log_object_check
  check (object_kind in ('case', 'evidence', 'task', 'monitor', 'flow', 'run', 'list', 'batch'));
alter table public.core_audit_log add constraint core_audit_log_batch_id check (object_kind <> 'batch'
  or object_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

-- The third kind of signal (ADR-023).
alter table public.core_signals drop constraint core_signals_kind_check;
alter table public.core_signals add constraint core_signals_kind_check check (kind in ('wallet.risk_changed', 'wallet.listed', 'market.situation'));

create table public.market_batches (
  -- Given by the server before the import, so the signals can point at the batch they come from.
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  received_at timestamptz not null default now(),
  -- The exact text of the file (market-bundle/1): printable ASCII and line feeds, the last byte a line feed, 1 MiB at most.
  body text not null check (octet_length(body) between 2 and 1048576 and body !~ '[^\n -~]' and right(body, 1) = E'\n'),
  sha256 text not null,
  contract text not null check (contract = 'market-bundle/1'),
  data_kind text not null check (data_kind in ('synthetic', 'public')),
  -- The closed list of the file format (MARKET_BASES in core/kinds/market.ts): invented data only. The basis of public data
  -- joins it only once the owner has recorded its terms (03-market.md; security review of MS1, L-2).
  basis text not null check (basis in ('synthetic')),
  venue text not null check (char_length(venue) <= 32 and venue ~ '^[a-z0-9]+(-[a-z0-9]+){0,4}$'),
  observed_from timestamptz not null,
  observed_until timestamptz not null,
  -- Situation lines; line 1 is the header.
  items smallint not null check (items between 0 and 45),
  -- The SHA-256 of every line without its line feed, the header first.
  line_sha256 text[] not null,
  -- The counters of the header as compact JSON text (03-market.md: up to 4 KB).
  counts text not null check (octet_length(counts) <= 4096),
  check (sha256 = public.core_sha256(body)),
  check (cardinality(line_sha256) = items + 1 and cardinality(string_to_array(left(body, -1), E'\n')) = items + 1),
  constraint market_batches_synthetic_venue check ((data_kind = 'synthetic') = (venue like 'syn-%')),
  constraint market_batches_synthetic_basis check ((data_kind = 'synthetic') = (basis = 'synthetic')),
  check (observed_until > observed_from and observed_until <= observed_from + interval '7 days'),
  unique (owner_id, sha256)
);
create index market_batches_owner on public.market_batches (owner_id, received_at desc, id desc);
alter table public.market_batches enable row level security;
revoke all on public.market_batches from public, anon, authenticated, service_role;
grant select, insert on public.market_batches to service_role;

-- A batch is evidence: once written, never changed (C-22). Grants already refuse the server role; the trigger refuses every
-- role, the table owner included. Freeing space is the local archive script's job (00-security.md, section 8).
create function public.market_batches_append_only() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'WC403', message = 'market_batches is append-only';
end;
$$;
create trigger market_batches_no_update before update or delete on public.market_batches
  for each row execute function public.market_batches_append_only();
create trigger market_batches_no_truncate before truncate on public.market_batches
  for each statement execute function public.market_batches_append_only();

-- Space (00-security.md, section 8): «Рынок: партии» is a part of 40 MiB. Every other part, 'signals' and 'flows'
-- included, as in 20261217040000.
create or replace function public.core_space_caps() returns table(part text, cap bigint)
language sql stable security invoker set search_path = '' as $$
  values ('database', 400::bigint * 1048576), ('reserve', 450::bigint * 1048576), ('guest_copies', 60::bigint * 1048576),
    ('cases', 100::bigint * 1048576), ('cases_day', 20::bigint * 1048576), ('audit', 20::bigint * 1048576),
    ('signals', 30::bigint * 1048576), ('flows', 50::bigint * 1048576), ('other', 60::bigint * 1048576),
    ('market', 40::bigint * 1048576)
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
        when 'market_batches' then 'market'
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
        from public.flow_versions v where v.requested_at > now() - interval '30 days')
      when 'market' then (select coalesce(sum(pg_catalog.pg_column_size(m.body)), 0)::bigint
        from public.market_batches m where m.received_at > now() - interval '30 days') end
  from parts p join public.core_space_caps() caps on caps.part = p.part
  group by p.part, caps.cap;
$$;

-- 'cases', 'signals', 'flows' and 'market': the part and the 400 MiB mark. 'reserve': the whole database stays under 450 MiB
-- with p_added more.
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
  if p_part is null or p_part not in ('cases', 'signals', 'flows', 'market') then
    raise exception using errcode = '22023', message = 'core_space_ok: unknown part';
  end if;
  select bool_and(s.bytes + greatest(coalesce(p_added, 0), 0) <= s.cap) into fits
    from public.core_space() s where s.part in ('database', p_part);
  return coalesce(fits, false);
end;
$$;

-- Step 1 of emit_signal for the radar: the function of 20261217030000 under a new name, its body and rights as they were.
alter function public.core_signal_fault(jsonb) rename to core_signal_fault_monitor;

-- Step 1 of emit_signal for a market situation (contract §6; core/kinds/market.ts): every object is closed, every string
-- matches its pattern, every number is a whole number in its range. Subjects, the group and the repeat key all come from
-- one situation: its venue, pair and first minute. Synthetic data needs a `syn-` venue and the basis `synthetic`, and
-- the other way round (market test 8); the basis comes from the closed list of market_batches.basis (security review of
-- MS1, L-2); incomplete data is never high (00-security.md, section 11). There is no free text.
create function public.core_signal_fault_market(p jsonb) returns text
language plpgsql immutable security invoker set search_path = '' as $$
declare
  ref jsonb := p->'sourceRef';
  coverage jsonb := p->'coverage';
  facts jsonb := p->'facts';
  item jsonb;
  codes text[] := '{}';
  subject text[];
  synthetic boolean;
  i integer;
  -- ASCII digits only: \d would follow the database's locale.
  minute_re text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00Z$';
  version_re text := '^[0-9a-z]+([./+_-][0-9a-z]+)*$';
  minutes_re text := '^([1-9][0-9]?|1[01][0-9]|120)$';
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' then return 'envelope'; end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(p) k where k not in ('v', 'source', 'sourceRef', 'kind', 'rule', 'coRules',
      'severity', 'dataKind', 'subjects', 'occurredAt', 'detectedAt', 'coverage', 'dedupeKey', 'groupKey', 'facts')) then
    return 'unknown_field';
  end if;
  if p->'v' is distinct from '1'::jsonb then return 'v'; end if;
  if p->'source' is distinct from '"market"'::jsonb then return 'source'; end if;
  -- The batch, the line of the file (the header is line 1) and the sums of both.
  if pg_catalog.jsonb_typeof(ref) is distinct from 'object' then return 'sourceRef'; end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(ref) k where k not in ('kind', 'id', 'sha256', 'item', 'itemSha256'))
      or ref->'kind' is distinct from '"market_batch"'::jsonb
      or pg_catalog.jsonb_typeof(ref->'id') is distinct from 'string'
      or ref->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or pg_catalog.jsonb_typeof(ref->'sha256') is distinct from 'string' or ref->>'sha256' !~ '^[0-9a-f]{64}$'
      or pg_catalog.jsonb_typeof(ref->'item') is distinct from 'string' or ref->>'item' !~ '^([2-9]|[1-3][0-9]|4[0-6])$'
      or pg_catalog.jsonb_typeof(ref->'itemSha256') is distinct from 'string' or ref->>'itemSha256' !~ '^[0-9a-f]{64}$' then
    return 'sourceRef';
  end if;
  if p->'kind' is distinct from '"market.situation"'::jsonb then return 'kind'; end if;
  -- The main rule, then at most 20 others, each once.
  if pg_catalog.jsonb_typeof(p->'coRules') is distinct from 'array' then return 'coRules'; end if;
  if pg_catalog.jsonb_array_length(p->'coRules') > 20 then return 'coRules'; end if;
  for item in select r.value from pg_catalog.jsonb_array_elements(pg_catalog.jsonb_build_array(p->'rule') || (p->'coRules')) r loop
    if pg_catalog.jsonb_typeof(item) is distinct from 'object' then return 'rule'; end if;
    if exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('code', 'version'))
        or pg_catalog.jsonb_typeof(item->'code') is distinct from 'string' or item->>'code' !~ '^(PRC|VOL|TRD|CLS)-[0-9]{2}$'
        or pg_catalog.jsonb_typeof(item->'version') is distinct from 'string' or pg_catalog.char_length(item->>'version') > 32
        or item->>'version' !~ version_re then
      return 'rule';
    end if;
    codes := codes || (item->>'code');
  end loop;
  if (select count(distinct c) from pg_catalog.unnest(codes) c) <> pg_catalog.cardinality(codes) then return 'rule'; end if;
  if p->>'severity' is null or p->>'severity' not in ('low', 'medium', 'high') then return 'severity'; end if;
  -- The pair and the situation: `instrument:<venue>:<pair>`, `situation:<venue>:<pair>:<first minute>`. No account or person.
  if pg_catalog.jsonb_typeof(p->'subjects') is distinct from 'array' then return 'subjects'; end if;
  if pg_catalog.jsonb_array_length(p->'subjects') <> 2 or pg_catalog.jsonb_typeof(p->'subjects'->0) <> 'string'
      or pg_catalog.jsonb_typeof(p->'subjects'->1) <> 'string' then
    return 'subjects';
  end if;
  subject := pg_catalog.regexp_match(p->'subjects'->>1, '^situation:([a-z0-9]+(?:-[a-z0-9]+){0,4}):([A-Z0-9]{2,20}):([0-9]{8}T[0-9]{4}Z)$');
  if subject is null or pg_catalog.char_length(subject[1]) > 32
      or p->'subjects'->>0 is distinct from 'instrument:' || subject[1] || ':' || subject[2] then
    return 'subjects';
  end if;
  if p->>'dataKind' is null or p->>'dataKind' not in ('synthetic', 'public') then return 'dataKind'; end if;
  synthetic := p->>'dataKind' = 'synthetic';
  if synthetic <> (subject[1] like 'syn-%') then return 'dataKind'; end if;
  if pg_catalog.jsonb_typeof(p->'occurredAt') is distinct from 'string' or p->>'occurredAt' !~ minute_re then return 'occurredAt'; end if;
  if pg_catalog.jsonb_typeof(p->'detectedAt') is distinct from 'string' or p->>'detectedAt' !~ minute_re then return 'detectedAt'; end if;
  -- The first minute of the situation is the minute it occurred.
  if subject[3] <> pg_catalog.translate(pg_catalog.left(p->>'occurredAt', 16), '-:', '') || 'Z' then return 'subjects'; end if;
  if pg_catalog.jsonb_typeof(coverage) is distinct from 'object' then return 'coverage'; end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(coverage) k where k not in ('state', 'notes'))
      or coverage->>'state' is null or coverage->>'state' not in ('complete', 'partial')
      or pg_catalog.jsonb_typeof(coverage->'notes') is distinct from 'array' then
    return 'coverage';
  end if;
  if pg_catalog.jsonb_array_length(coverage->'notes') > 5
      or exists (select 1 from pg_catalog.jsonb_array_elements(coverage->'notes') e
        where e not in ('"late_fill"', '"backfilled"', '"gap_adjacent"', '"trades_missing"', '"baseline_short"'))
      or (select count(distinct e) from pg_catalog.jsonb_array_elements(coverage->'notes') e) <> pg_catalog.jsonb_array_length(coverage->'notes')
      or (coverage->>'state' = 'complete') <> (pg_catalog.jsonb_array_length(coverage->'notes') = 0) then
    return 'coverage';
  end if;
  if coverage->>'state' = 'partial' and p->>'severity' = 'high' then return 'severity'; end if;
  -- One situation is one signal (C-14); one pair and UTC day is one task.
  if p->'dedupeKey' is distinct from pg_catalog.to_jsonb('market:' || subject[1] || ':' || subject[2] || ':' || subject[3]) then
    return 'dedupeKey';
  end if;
  if p->'groupKey' is distinct from pg_catalog.to_jsonb('market:' || subject[1] || ':' || subject[2] || ':' || pg_catalog.left(p->>'occurredAt', 10)) then
    return 'groupKey';
  end if;
  -- Facts: the times, the rules with their excess over the threshold, the engine's ordering score, the basis and the selection.
  if pg_catalog.jsonb_typeof(facts) is distinct from 'object' then return 'facts'; end if;
  if pg_catalog.octet_length(facts::text) > 8192
      or exists (select 1 from pg_catalog.jsonb_object_keys(facts) k where k not in ('start', 'end', 'peak', 'minutes', 'rules', 'families',
        'engineRisk', 'concurrentPairs', 'basis', 'selection', 'engine'))
      or facts->'start' is distinct from p->'occurredAt'
      or pg_catalog.jsonb_typeof(facts->'end') is distinct from 'string' or facts->>'end' !~ minute_re
      or pg_catalog.jsonb_typeof(facts->'peak') is distinct from 'string' or facts->>'peak' !~ minute_re
      or pg_catalog.jsonb_typeof(facts->'minutes') is distinct from 'number' or facts->>'minutes' !~ minutes_re
      or pg_catalog.jsonb_typeof(facts->'engineRisk') is distinct from 'number' or facts->>'engineRisk' !~ '^([0-9]|[1-9][0-9]|100)$'
      or pg_catalog.jsonb_typeof(facts->'concurrentPairs') is distinct from 'number' or facts->>'concurrentPairs' !~ '^(0|[1-9][0-9]{0,3}|10000)$'
      or pg_catalog.jsonb_typeof(facts->'basis') is distinct from 'string' or facts->>'basis' not in ('synthetic')
      or (facts->>'basis' = 'synthetic') <> synthetic
      or pg_catalog.jsonb_typeof(facts->'rules') is distinct from 'array'
      or pg_catalog.jsonb_typeof(facts->'selection') is distinct from 'object'
      or pg_catalog.jsonb_typeof(facts->'engine') is distinct from 'object' then
    return 'facts';
  end if;
  if pg_catalog.jsonb_array_length(facts->'rules') <> pg_catalog.cardinality(codes) then return 'facts'; end if;
  for i in 0 .. pg_catalog.cardinality(codes) - 1 loop
    item := facts->'rules'->i;
    if pg_catalog.jsonb_typeof(item) is distinct from 'object' then return 'facts'; end if;
    if exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('code', 'minutes', 'excess'))
        or item->'code' is distinct from pg_catalog.to_jsonb(codes[i + 1])
        or pg_catalog.jsonb_typeof(item->'minutes') is distinct from 'number' or item->>'minutes' !~ minutes_re
        or pg_catalog.jsonb_typeof(item->'excess') is distinct from 'string' or item->>'excess' !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,12})?$' then
      return 'facts';
    end if;
  end loop;
  -- The families of the rules, in the order PRC, VOL, TRD, CLS.
  if facts->'families' is distinct from (select coalesce(pg_catalog.jsonb_agg(f.family order by f.place), '[]'::jsonb)
      from pg_catalog.unnest(array['PRC', 'VOL', 'TRD', 'CLS']) with ordinality f(family, place)
      where exists (select 1 from pg_catalog.unnest(codes) c where pg_catalog.left(c, 3) = f.family)) then
    return 'facts';
  end if;
  item := facts->'selection';
  if exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('version', 'rank', 'reason'))
      or item->'version' is distinct from '1'::jsonb
      or pg_catalog.jsonb_typeof(item->'rank') is distinct from 'number' or item->>'rank' !~ '^([1-9]|[1-3][0-9]|4[0-5])$'
      or item->>'reason' is null or item->>'reason' not in ('ranked', 'sample')
      or (item->>'reason' = 'sample' and p->>'severity' <> 'low') then
    return 'facts';
  end if;
  item := facts->'engine';
  if exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('version', 'state'))
      or pg_catalog.jsonb_typeof(item->'version') is distinct from 'string' or pg_catalog.char_length(item->>'version') > 32
      or item->>'version' !~ version_re or item->'state' is distinct from '"none"'::jsonb then
    return 'facts';
  end if;
  return null;
end;
$$;

-- Step 1 of emit_signal: what is wrong with an envelope, or null. Each source has its own closed list.
create function public.core_signal_fault(p jsonb) returns text
language sql immutable security invoker set search_path = ''
return case when p->>'source' = 'market' then public.core_signal_fault_market(p) else public.core_signal_fault_monitor(p) end;

-- The import of one file (03-market.md, «import_market_batch»). The route has read the bytes, checked them against the
-- sum the owner pasted and built one envelope per situation line, in file order. Answers {result: imported | exists |
-- storage_limit | batch_limit | capped, …}; a full journal raises WC429, as the journal itself does; arguments that do
-- not fit each other raise 22023. A refusal comes before the first write (security review of MS1, M-1).
create function public.import_market_batch(p_owner uuid, p_id uuid, p_body text, p_sha256 text, p_signals jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  lines text[];
  sums text[];
  header jsonb;
  situation jsonb;
  envelope jsonb;
  outcome jsonb;
  failure jsonb;
  batch public.market_batches%rowtype;
  day_start timestamptz := pg_catalog.date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  journal_day timestamptz;
  used integer;
  stored integer := 0;
  repeated integer := 0;
  opened integer;
  held uuid[] := '{}';
  i integer;
  -- What the signals of the file would write, worked out before anything is written.
  allowance jsonb;
  room jsonb := '{}';
  left_in_task integer;
  fresh integer := 0;
  first_fresh integer;
  added bigint := 0;
  new_high integer := 0;
  new_shared integer := 0;
  over integer;
  site_rows bigint;
  owner_rows bigint;
begin
  if p_owner is null or p_id is null or p_body is null or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
      or pg_catalog.jsonb_typeof(p_signals) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'import_market_batch: arguments';
  end if;
  if public.core_sha256(p_body) <> p_sha256 then raise exception using errcode = '22023', message = 'import_market_batch: sha256'; end if;
  -- One import of an owner at a time: the sum, the space and the count of the day are read under this lock (C-12).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('market_import:' || p_owner::text, 0));
  -- The same bytes again write nothing (market test 2).
  select * into batch from public.market_batches where owner_id = p_owner and sha256 = p_sha256;
  if found then
    return pg_catalog.jsonb_build_object('result', 'exists', 'batch', batch.id, 'items', batch.items, 'receivedAt', batch.received_at);
  end if;
  -- The part «Рынок: партии» and the 400 MiB mark, with the numbers (C-39).
  if not public.core_space_ok('market', pg_catalog.octet_length(p_body)) then
    return pg_catalog.jsonb_build_object('result', 'storage_limit', 'added', pg_catalog.octet_length(p_body),
      'parts', (select pg_catalog.jsonb_object_agg(s.part, pg_catalog.jsonb_build_object('bytes', s.bytes, 'cap', s.cap))
        from public.core_space() s where s.part in ('market', 'database')));
  end if;
  select count(*) into used from public.market_batches where owner_id = p_owner and received_at >= day_start;
  if used >= 5 then return pg_catalog.jsonb_build_object('result', 'batch_limit', 'used', used, 'limit', 5); end if;
  lines := pg_catalog.string_to_array(pg_catalog.left(p_body, -1), E'\n');
  sums := array(select public.core_sha256(l.line) from pg_catalog.unnest(lines) with ordinality l(line, place) order by l.place);
  if pg_catalog.cardinality(lines) - 1 <> pg_catalog.jsonb_array_length(p_signals) then
    raise exception using errcode = '22023', message = 'import_market_batch: signals';
  end if;
  header := lines[1]::jsonb;
  -- Every envelope belongs to its line: this batch, the line's number and sum, the situation, its strength and start. It
  -- also passes step 1 of emit_signal here, so a refused envelope stops the import before the batch is written.
  for i in 2 .. pg_catalog.cardinality(lines) loop
    envelope := p_signals->(i - 2);
    situation := lines[i]::jsonb;
    if envelope->'sourceRef' is distinct from pg_catalog.jsonb_build_object('kind', 'market_batch', 'id', p_id, 'sha256', p_sha256,
          'item', i::text, 'itemSha256', sums[i])
        or envelope->>'dedupeKey' is distinct from 'market:' || (situation->>'id')
        or envelope->>'severity' is distinct from situation->'promote'->>'severity'
        or envelope->>'occurredAt' is distinct from situation->>'start'
        or envelope->>'dataKind' is distinct from header->>'dataKind'
        or pg_catalog.octet_length(envelope::text) > 16384 or public.core_signal_fault(envelope) is not null then
      raise exception using errcode = '22023', message = 'import_market_batch: signal of line ' || i;
    end if;
  end loop;
  -- Every line is another situation, as the reader requires.
  if (select count(distinct e->>'dedupeKey') from pg_catalog.jsonb_array_elements(p_signals) e) <> pg_catalog.jsonb_array_length(p_signals) then
    raise exception using errcode = '22023', message = 'import_market_batch: a situation twice';
  end if;
  -- What emit_signal would do with each envelope, in file order, worked out before anything is written: a dead row of an
  -- undone import would still count in the parts and toward the 400 MiB mark (security review of MS1, M-1). A situation
  -- already stored is a repeat and writes nothing. Any other is a new signal: it joins the open task of its pair and day
  -- while that task holds fewer than 150 signals, or else opens a task, which spends the day's allowance of its class
  -- (C-38) and writes one journal row of the site.
  allowance := public.core_signal_allowance(p_owner, 'market');
  for i in 0 .. pg_catalog.jsonb_array_length(p_signals) - 1 loop
    envelope := p_signals->i;
    continue when exists (select 1 from public.core_signals s where s.owner_id = p_owner and s.dedupe_key = envelope->>'dedupeKey');
    fresh := fresh + 1;
    first_fresh := coalesce(first_fresh, i + 2);
    -- The text, and 2 KiB for its row, its share of a task and their index entries: the 43 signals of the invented file,
    -- 56,415 bytes of text, take 106 to 123 KB of the part once its pages exist; counted so, 144 KB.
    added := added + pg_catalog.octet_length(envelope::text) + 2048;
    left_in_task := (room->>(envelope->>'groupKey'))::integer;
    if left_in_task is null then
      select 150 - t.signal_count into left_in_task from public.core_tasks t where t.owner_id = p_owner and t.kind = 'triage'
        and t.origin_ref = envelope->>'groupKey' and t.state <> 'done' and t.signal_count < 150;
      left_in_task := coalesce(left_in_task, 0);
    end if;
    if left_in_task = 0 then
      if envelope->>'severity' = 'high' then
        new_high := new_high + 1;
        if new_high > (allowance->>'high')::integer then over := coalesce(over, i + 2); end if;
      else
        new_shared := new_shared + 1;
        if new_shared > (allowance->>'shared')::integer then over := coalesce(over, i + 2); end if;
      end if;
      left_in_task := 150;
    end if;
    room := room || pg_catalog.jsonb_build_object(envelope->>'groupKey', left_in_task - 1);
  end loop;
  -- The part «signals» and the 400 MiB mark, before the allowance, as in emit_signal (C-39).
  if fresh > 0 and not public.core_space_ok('signals', added) then
    return pg_catalog.jsonb_build_object('result', 'capped', 'reason', 'space', 'line', first_fresh);
  end if;
  if over is not null then
    return pg_catalog.jsonb_build_object('result', 'capped', 'reason', 'allowance', 'line', over, 'allowance', allowance);
  end if;
  -- The day's journal (the caps of core_audit_chain, 20261217020000): a row of the site for every new task, then the
  -- owner's row of the import. The reserve of 450 MiB that journal rows are written from needs no check of its own: the
  -- parts above already keep the database under its 400 MiB mark with this file.
  journal_day := pg_catalog.date_trunc('day', pg_catalog.clock_timestamp() at time zone 'UTC') at time zone 'UTC';
  select count(*) filter (where l.actor_kind = 'system'), count(*) filter (where l.actor_kind = 'owner') into site_rows, owner_rows
    from public.core_audit_log l where l.owner_id = p_owner and l.action not like 'legacy.%' and l.at >= journal_day;
  if (new_high + new_shared > 0 and site_rows + new_high + new_shared > 2000) or owner_rows >= 2000 then
    raise exception using errcode = 'WC429', message = 'audit_daily_limit';
  end if;
  -- All or nothing: a signal that is not saved after all (another writer in between) undoes the batch, the signals before
  -- it and their tasks (market test 13).
  begin
    insert into public.market_batches (id, owner_id, body, sha256, contract, data_kind, basis, venue, observed_from, observed_until,
        items, line_sha256, counts)
      values (p_id, p_owner, p_body, p_sha256, header->>'contract', header->>'dataKind', header->>'basis', header->>'venue',
        (header->>'observedFrom')::timestamptz, (header->>'observedUntil')::timestamptz, pg_catalog.cardinality(lines) - 1, sums,
        -- Codes and numbers only, so no string holds ': ' or ', ': without the spaces jsonb prints, the counters take no
        -- more bytes than in the file (keys in jsonb's order), and the file kept them under 4 KB.
        pg_catalog.replace(pg_catalog.replace((header->'counts')::text, ': ', ':'), ', ', ','));
    for i in 0 .. pg_catalog.jsonb_array_length(p_signals) - 1 loop
      outcome := public.emit_signal(p_owner, (p_signals->i)::text);
      if outcome->>'result' = 'capped' then
        failure := pg_catalog.jsonb_build_object('reason', outcome->>'reason', 'line', i + 2);
        raise exception using errcode = 'WC410', message = 'import_market_batch: capped';
      end if;
      if outcome->>'result' = 'stored' then stored := stored + 1;
      elsif outcome->>'result' = 'duplicate' then repeated := repeated + 1;
      else raise exception using errcode = '22023', message = 'import_market_batch: answer of emit_signal';
      end if;
      held := held || (outcome->>'task_id')::uuid;
    end loop;
    select count(*) into opened from public.core_tasks where owner_id = p_owner and id = any(held) and created_at = now();
    perform public.core_audit(p_owner, 'owner', 'market.import', 'batch', p_id::text, pg_catalog.jsonb_build_object(
      'sha256', p_sha256, 'bytes', pg_catalog.octet_length(p_body), 'items', pg_catalog.cardinality(lines) - 1, 'stored', stored,
      'duplicate', repeated, 'tasks', (select count(distinct t) from pg_catalog.unnest(held) t), 'opened', opened));
  exception when sqlstate 'WC410' then
    return pg_catalog.jsonb_build_object('result', 'capped', 'reason', failure->>'reason', 'line', failure->'line',
      'allowance', public.core_signal_allowance(p_owner, 'market'));
  end;
  return pg_catalog.jsonb_build_object('result', 'imported', 'batch', p_id, 'items', pg_catalog.cardinality(lines) - 1, 'stored', stored,
    'duplicate', repeated, 'tasks', (select count(distinct t) from pg_catalog.unnest(held) t), 'opened', opened);
end;
$$;

-- The owner's batches, newest first, 30 a page; `p_cursor` is the last batch of the previous page.
create function public.list_market_batches(p_owner uuid, p_cursor uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with page as (
    select b.id, b.received_at, b.sha256, b.contract, b.data_kind, b.basis, b.venue, b.observed_from, b.observed_until, b.items, b.counts
    from public.market_batches b
    where b.owner_id = p_owner
      and (p_cursor is null or (b.received_at, b.id) < (select c.received_at, c.id from public.market_batches c
        where c.owner_id = p_owner and c.id = p_cursor))
    order by b.received_at desc, b.id desc
    limit 31
  ), shown as (
    select * from page order by received_at desc, id desc limit 30
  )
  select pg_catalog.jsonb_build_object(
    'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', s.id, 'receivedAt', s.received_at, 'sha256', s.sha256,
        'contract', s.contract, 'dataKind', s.data_kind, 'basis', s.basis, 'venue', s.venue, 'observedFrom', s.observed_from,
        'observedUntil', s.observed_until, 'items', s.items, 'counts', s.counts::jsonb) order by s.received_at desc, s.id desc) from shown s), '[]'::jsonb),
    'next', case when (select count(*) from page) > 30
      then (select s.id from shown s order by s.received_at desc, s.id desc offset 29 limit 1) end);
$$;

-- One exact line of a batch (line 1 is the header) with its sum computed again, the header, and the sums of the whole
-- file: as computed now, as the row keeps it and as the journal wrote it at the import. Null when the batch is not the
-- owner's or the line is not in it. A difference writes `evidence.mismatch` once a UTC day per line (market test 17), as a
-- row of the site: the core counts mismatches with the site's rows (20261217020000). When the journal of the day or the
-- database is full, the line is still answered as not matching, and a later read writes the row (security review of
-- MS1, L-3).
create function public.read_market_item(p_owner uuid, p_batch uuid, p_line integer) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  batch public.market_batches%rowtype;
  computed text;
  journaled text;
  line_text text;
  line_sum text;
  header_text text;
  matches boolean;
begin
  select * into batch from public.market_batches where id = p_batch and owner_id = p_owner;
  if not found or p_line is null or p_line not between 1 and batch.items + 1 then return null; end if;
  computed := public.core_sha256(batch.body);
  -- The chain of hashes keeps the sum of the import apart from the row (C-22).
  select l.detail::jsonb->>'sha256' into journaled from public.core_audit_log l
    where l.owner_id = p_owner and l.object_kind = 'batch' and l.object_id = p_batch::text and l.action = 'market.import'
    order by l.seq limit 1;
  line_text := pg_catalog.split_part(batch.body, E'\n', p_line);
  header_text := pg_catalog.split_part(batch.body, E'\n', 1);
  line_sum := public.core_sha256(line_text);
  matches := computed = batch.sha256 and journaled is not distinct from batch.sha256
    and line_sum = batch.line_sha256[p_line] and public.core_sha256(header_text) = batch.line_sha256[1];
  if not matches and not exists (select 1 from public.core_audit_log l
      where l.owner_id = p_owner and l.object_kind = 'batch' and l.object_id = p_batch::text and l.action = 'evidence.mismatch'
        and l.detail::jsonb->>'line' = p_line::text and l.at >= pg_catalog.date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') then
    begin
      perform public.core_audit(p_owner, 'system', 'evidence.mismatch', 'batch', p_batch::text, pg_catalog.jsonb_build_object(
        'line', p_line, 'sha256', batch.sha256, 'computed', computed, 'journal', journaled, 'lineSha256', batch.line_sha256[p_line],
        'lineComputed', line_sum));
    exception when sqlstate 'WC429' or sqlstate 'WC415' then
      null;
    end;
  end if;
  return pg_catalog.jsonb_build_object('batch', batch.id, 'line', p_line, 'items', batch.items, 'receivedAt', batch.received_at,
    'text', line_text, 'sha256', line_sum, 'stored', batch.line_sha256[p_line], 'header', header_text,
    'batchSha256', computed, 'batchStored', batch.sha256, 'journal', journaled, 'matches', matches);
end;
$$;

revoke all on function public.market_batches_append_only(), public.core_signal_fault_market(jsonb), public.core_signal_fault(jsonb),
  public.import_market_batch(uuid, uuid, text, text, jsonb), public.list_market_batches(uuid, uuid), public.read_market_item(uuid, uuid, integer)
  from public, anon, authenticated;
-- core_signal_fault and core_signal_fault_market run inside emit_signal, under the server role.
grant execute on function public.core_signal_fault_market(jsonb), public.core_signal_fault(jsonb),
  public.import_market_batch(uuid, uuid, text, text, jsonb), public.list_market_batches(uuid, uuid), public.read_market_item(uuid, uuid, integer)
  to service_role;

commit;
