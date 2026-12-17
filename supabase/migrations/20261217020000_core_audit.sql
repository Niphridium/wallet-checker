-- Wave C1 «Доказуемые дела», migration 1 of 2: the adding one (plan.md, C1; 01-core-cases.md; ADR-003, ADR-004, ADR-005).
-- New next to old, so the previous release keeps working until the deploy: `closed` stays an ordinary column that
-- transition_case writes together with `status`; transition_wallet_case and the 4-argument commit_wallet_case stay.
-- Migration 2 (20261217070000) removes them after the deploy and the PT checks: its name sorts after every adding
-- migration of the night, the order in which the owner applies them (docs/RELEASE.ru.md).
--
-- 1. core_sha256: one SHA-256 of a text for the whole database (ADR-005).
-- 2. core_audit_log: one append-only journal, one hash chain per owner (C-23). A row is written by the SQL function
--    that makes the change, in the same transaction. Its before-insert trigger takes a lock per owner and sets
--    `seq`, `at`, `prev_hash`, `detail_sha256`, `hash` and `xact`; other triggers refuse update, delete and truncate.
--    `xact` (the transaction that wrote the row, outside the hash) lets migration 2 (20261217070000) require a row
--    about a case from the same transaction as any change of its header or a new version (security review of C1, F3).
-- 3. Sums of evidence: wallet_case_versions.sha256 and wallet_reports.stored_sha256 over the exact `::text` of the
--    jsonb (ADR-005, variant Б). New rows get them on insert ('insert'); existing rows once here ('as_found').
-- 4. The case header (ADR-003): status, disposition, priority, due_at, rev. transition_case changes only the header
--    and writes one journal row instead of a full copy of the document per status change (T-09).
-- 5. Space (00-security.md, section 8): the journal is a part of 20 MiB on the space line; its rows are written up to
--    the 450 MiB reserve of the database, above the 400 MiB mark where evidence stops (C-39).
-- No function here is SECURITY DEFINER; the browser roles get nothing (C-07).
begin;

create function public.core_sha256(p text) returns text
language sql immutable strict security invoker set search_path = ''
return pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p, 'UTF8')), 'hex');

create table public.core_audit_log (
  owner_id uuid not null references auth.users(id) on delete restrict,
  seq bigint not null check (seq > 0),
  -- Whole milliseconds, so the text form in the hash is the same in SQL and in a browser (Date.toISOString).
  at timestamptz not null,
  -- 'owner': the signed-in owner (actor_id is his id, review F3); 'system': a job of the site (actor_id is null).
  actor_kind text not null check (actor_kind in ('owner', 'system')),
  -- No foreign key on purpose: the row outlives the account it names (design-core.md, 6.3).
  actor_id uuid,
  -- The closed list of C1. A later wave that writes another action extends this check in its own migration.
  action text not null constraint core_audit_log_action_check check (action in (
    'case.version', 'case.close', 'case.reopen', 'case.archive', 'case.restore', 'case.export',
    'evidence.backfill', 'evidence.mismatch', 'legacy.close', 'legacy.reopen')),
  object_kind text not null constraint core_audit_log_object_check check (object_kind in ('case', 'evidence')),
  object_id text not null check (char_length(object_id) between 1 and 100),
  -- The transaction that wrote the row. Set by the trigger below, never given; not covered by the hash, not in backups.
  xact xid8 not null default pg_catalog.pg_current_xact_id(),
  -- The JSON text of the decision: codes, reason, approval, version and sum. A reason of 2,000 Cyrillic characters
  -- takes 4,000 bytes, so the cap is 8 KiB.
  detail text not null check (octet_length(detail) <= 8192),
  detail_sha256 text not null check (detail_sha256 ~ '^[0-9a-f]{64}$'),
  prev_hash text not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  primary key (owner_id, seq),
  check ((actor_kind = 'system') = (actor_id is null)),
  check (actor_kind <> 'owner' or actor_id = owner_id),
  -- A case row names the case by its number, in the form uuid::text prints it.
  check (object_kind <> 'case' or object_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
);
create index core_audit_log_object on public.core_audit_log (owner_id, object_kind, object_id, seq);
create index core_audit_log_day on public.core_audit_log (owner_id, at);
alter table public.core_audit_log enable row level security;
revoke all on public.core_audit_log from public, anon, authenticated, service_role;
grant select, insert on public.core_audit_log to service_role;

-- The hash of a row: SHA-256 of prev_hash, seq, owner, time (UTC, milliseconds), actor kind and id, action, object kind
-- and id, and the sum of the detail, joined by line feeds. It covers the sum of the detail, not its text (ADR-004).
create function public.core_audit_hash(r public.core_audit_log) returns text
language sql stable security invoker set search_path = ''
return public.core_sha256(pg_catalog.concat_ws(E'\n', r.prev_hash, r.seq::text, r.owner_id::text,
  pg_catalog.to_char(r.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), r.actor_kind, coalesce(r.actor_id::text, ''),
  r.action, r.object_kind, r.object_id, r.detail_sha256));

-- Before insert. The table owner (a migration, or cases.py restoring a backup) may give `at`; the site's server role
-- may not, and only it is held to the limits. Given chain fields that differ from the computed ones are refused, so a
-- restore re-checks every row it writes. `xact` is always this transaction.
create function public.core_audit_chain() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  last_seq bigint;
  last_hash text;
  table_owner boolean;
  given_seq bigint := new.seq;
  given_prev text := new.prev_hash;
  given_detail text := new.detail_sha256;
  given_hash text := new.hash;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core_audit:' || new.owner_id::text, 0));
  new.xact := pg_catalog.pg_current_xact_id();
  select pg_catalog.pg_get_userbyid(c.relowner) = current_user into table_owner
    from pg_catalog.pg_class c where c.oid = 'public.core_audit_log'::regclass;
  if not table_owner or new.at is null then
    new.at := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  else
    new.at := pg_catalog.date_trunc('milliseconds', new.at);
  end if;
  if not table_owner then
    -- At most 2,000 rows of the owner's chain a UTC day for each kind of actor: the owner's rows and the site's rows
    -- (finished deep checks, mismatches) count apart, so a full day of one does not stop the other (review N1). Closing
    -- a case has its own cap of 2,500, so a case can still be closed on a full day (C-12; core test 25; review F7).
    -- Rows `legacy.*` come only from migrations, which these limits do not hold: they do not count, and the site's role
    -- may not write one (security review of C2, round 2, N2).
    if new.action like 'legacy.%' then
      raise exception using errcode = 'WC403', message = 'core_audit: legacy rows come only from migrations';
    end if;
    if (select count(*) from public.core_audit_log l where l.owner_id = new.owner_id and l.actor_kind = new.actor_kind
        and l.action not like 'legacy.%' and l.at >= (pg_catalog.date_trunc('day', new.at at time zone 'UTC') at time zone 'UTC'))
        >= (case when new.action = 'case.close' then 2500 else 2000 end) then
      raise exception using errcode = 'WC429', message = 'audit_daily_limit';
    end if;
    -- Journal rows are written from the reserve up to 450 MiB of the whole database (C-39).
    if not public.core_space_ok('reserve', pg_catalog.octet_length(new.detail) + 512) then
      raise exception using errcode = 'WC415', message = 'audit_storage_limit';
    end if;
  end if;
  select l.seq, l.hash into last_seq, last_hash from public.core_audit_log l
    where l.owner_id = new.owner_id order by l.seq desc limit 1;
  new.seq := coalesce(last_seq, 0) + 1;
  new.prev_hash := coalesce(last_hash, pg_catalog.repeat('0', 64));
  new.detail_sha256 := public.core_sha256(new.detail);
  new.hash := public.core_audit_hash(new);
  if (given_seq is not null and given_seq <> new.seq) or (given_prev is not null and given_prev <> new.prev_hash)
      or (given_detail is not null and given_detail <> new.detail_sha256) or (given_hash is not null and given_hash <> new.hash) then
    raise exception using errcode = 'WC409', message = 'audit_chain_mismatch';
  end if;
  return new;
end;
$$;
create trigger core_audit_log_chain before insert on public.core_audit_log
  for each row execute function public.core_audit_chain();

create function public.core_audit_append_only() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'WC403', message = 'core_audit_log is append-only';
end;
$$;
create trigger core_audit_log_no_change before update or delete on public.core_audit_log
  for each row execute function public.core_audit_append_only();
create trigger core_audit_log_no_truncate before truncate on public.core_audit_log
  for each statement execute function public.core_audit_append_only();

-- The one way the functions below write a row. 'owner' rows carry the owner's id as the actor.
create function public.core_audit(p_owner uuid, p_actor text, p_action text, p_object_kind text, p_object_id text, p_detail jsonb)
returns public.core_audit_log language plpgsql security invoker set search_path = '' as $$
declare
  written public.core_audit_log%rowtype;
begin
  if p_actor is null or p_actor not in ('owner', 'system') then
    raise exception using errcode = '22023', message = 'core_audit: unknown actor';
  end if;
  insert into public.core_audit_log (owner_id, actor_kind, actor_id, action, object_kind, object_id, detail)
    values (p_owner, p_actor, case when p_actor = 'owner' then p_owner end, p_action, p_object_kind, p_object_id, p_detail::text)
    returning * into written;
  return written;
end;
$$;

-- Sums of evidence (ADR-005, variant Б). The sum is of the exact text the database prints for the jsonb; a package
-- of schema 4 carries that text as version.json. A given sum that differs from the computed one is refused.
alter table public.wallet_case_versions
  add column sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  add column sha256_basis text check (sha256_basis in ('insert', 'as_found')),
  add constraint wallet_case_versions_sha256_pair check ((sha256 is null) = (sha256_basis is null));
alter table public.wallet_reports
  add column stored_sha256 text check (stored_sha256 ~ '^[0-9a-f]{64}$'),
  add column sha256_basis text check (sha256_basis in ('insert', 'as_found')),
  add constraint wallet_reports_sha256_pair check ((stored_sha256 is null) = (sha256_basis is null));

create function public.core_evidence_digest() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  computed text;
  table_owner boolean;
begin
  if tg_table_name = 'wallet_reports' then
    computed := public.core_sha256(new.report::text);
    if new.stored_sha256 is not null and new.stored_sha256 <> computed then
      raise exception using errcode = 'WC409', message = 'evidence_digest_mismatch';
    end if;
    new.stored_sha256 := computed;
  else
    computed := public.core_sha256(new.document::text);
    if new.sha256 is not null and new.sha256 <> computed then
      raise exception using errcode = 'WC409', message = 'evidence_digest_mismatch';
    end if;
    new.sha256 := computed;
  end if;
  -- 'as_found' only from the table owner (cases.py restoring a backup); a row the site adds is 'insert' (review F6).
  select pg_catalog.pg_get_userbyid(c.relowner) = current_user into table_owner from pg_catalog.pg_class c where c.oid = tg_relid;
  new.sha256_basis := case when table_owner and new.sha256_basis = 'as_found' then 'as_found' else 'insert' end;
  return new;
end;
$$;
create trigger wallet_case_versions_digest before insert on public.wallet_case_versions
  for each row execute function public.core_evidence_digest();
create trigger wallet_reports_digest before insert on public.wallet_reports
  for each row execute function public.core_evidence_digest();

-- The one fill of existing rows. Report rows are immutable: their trigger is paused for this statement only.
update public.wallet_case_versions set sha256 = public.core_sha256(document::text), sha256_basis = 'as_found' where sha256 is null;
alter table public.wallet_reports disable trigger wallet_reports_immutable;
update public.wallet_reports set stored_sha256 = public.core_sha256(report::text), sha256_basis = 'as_found' where stored_sha256 is null;
alter table public.wallet_reports enable trigger wallet_reports_immutable;
-- Nothing on the site rewrites or removes a saved report (C-22, C-34).
revoke update, delete, truncate on public.wallet_reports from service_role;

-- The case header (ADR-003). `closed` stays an ordinary column until migration 2 (20261217070000).
alter table public.wallet_cases
  add column status text not null default 'in_work' constraint wallet_cases_status_check check (status in ('in_work', 'closed')),
  -- Disposition codes, list version 2 (src/core/cases/codes.ts). 'not_recorded' only for cases closed before C1.
  add column disposition text constraint wallet_cases_disposition_check check (disposition in ('suspicion', 'other_unfair_practice',
    'explained', 'accepted_practice', 'false_positive_logic', 'false_positive_data', 'insufficient_data', 'not_recorded')),
  add column priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  add column due_at timestamptz,
  add column rev integer not null default 0 check (rev >= 0),
  add constraint wallet_cases_disposition_status check ((status = 'closed') = (disposition is not null));
update public.wallet_cases set status = 'closed', disposition = 'not_recorded' where closed;

-- One journal row per owner for the fill above, with the numbers it covered (no row for an owner with nothing).
insert into public.core_audit_log (owner_id, actor_kind, action, object_kind, object_id, detail)
select f.owner_id, 'system', 'evidence.backfill', 'evidence', 'digests',
  pg_catalog.jsonb_build_object('basis', 'as_found', 'caseVersions', coalesce(f.versions, 0), 'reports', coalesce(f.reports, 0))::text
from (
  select coalesce(v.owner_id, r.owner_id) as owner_id, v.versions, r.reports
  from (select c.owner_id, count(*) as versions from public.wallet_case_versions cv join public.wallet_cases c on c.id = cv.case_id
        group by c.owner_id) v
  full join (select owner_id, count(*) as reports from public.wallet_reports group by owner_id) r on r.owner_id = v.owner_id
) f
order by f.owner_id;

-- Saves a version: as before, plus the author and one journal row with the version's sum. The space of cases is
-- checked by the existing trigger enforce_wallet_case_storage_budget, not here (00-security.md, section 8, point 5).
create function public.commit_wallet_case(p_owner uuid, p_actor text, p_case uuid, p_base integer, p_document jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  prior integer;
  next_version integer;
  digest text;
begin
  if p_actor is null or p_actor not in ('owner', 'system') then
    raise exception using errcode = '22023', message = 'commit_wallet_case: unknown actor';
  end if;
  -- Personal list matches never enter an immutable version, because a package carries its exact text (C-33).
  if pg_catalog.jsonb_typeof(p_document->'deepChecks') = 'array' and exists (select 1
      from pg_catalog.jsonb_array_elements(p_document->'deepChecks') item where item ? 'personalMatches') then
    raise exception using errcode = 'WC422', message = 'case_personal_data';
  end if;
  if p_base = 0 then
    insert into public.wallet_cases (id, owner_id, title, current_version)
    values (p_case, p_owner, p_document->>'title', 1)
    on conflict (id) do nothing
    returning current_version into next_version;
    if not found then
      select current_version into prior from public.wallet_cases where id = p_case and owner_id = p_owner;
      return coalesce(prior, 0);
    end if;
  else
    select current_version into prior from public.wallet_cases where id = p_case and owner_id = p_owner for update;
    if not found then return 0; end if;
    if prior <> p_base then return -prior; end if;
    next_version := prior + 1;
    update public.wallet_cases set title = p_document->>'title', current_version = next_version, updated_at = now()
      where id = p_case and owner_id = p_owner;
  end if;
  insert into public.wallet_case_versions (case_id, version, document) values (p_case, next_version, p_document)
    returning sha256 into digest;
  perform public.core_audit(p_owner, p_actor, 'case.version', 'case', p_case::text,
    pg_catalog.jsonb_build_object('version', next_version, 'sha256', digest));
  return next_version;
end;
$$;

-- The previous release calls the old signature until the deploy; migration 2 (20261217070000) drops it.
create or replace function public.commit_wallet_case(p_owner uuid, p_case uuid, p_base integer, p_document jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
begin
  return public.commit_wallet_case(p_owner, 'owner'::text, p_case, p_base, p_document);
end;
$$;

-- The three SQL callers of commit_wallet_case name their actor: the owner opens a case from an alert and stops a
-- check; a finished deep check is saved by the site's job. Bodies otherwise as in their last migrations.
create or replace function public.open_wallet_monitor_case(p_owner uuid, p_event uuid, p_document jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  linked_case uuid;
begin
  select case_id into linked_case from public.wallet_monitor_events
  where id = p_event and owner_id = p_owner for update;
  if not found then return null; end if;
  if linked_case is not null then return linked_case; end if;

  linked_case := gen_random_uuid();
  if public.commit_wallet_case(p_owner, 'owner'::text, linked_case, 0, p_document) <> 1 then
    raise exception 'Case creation failed';
  end if;
  update public.wallet_monitor_events
  set case_id = linked_case, status = case when status = 'new' then 'in_progress' else status end
  where id = p_event and owner_id = p_owner;
  return linked_case;
end;
$$;

create or replace function public.finish_wallet_deep_check(p_id uuid, p_lease uuid, p_report jsonb, p_error text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  job public.wallet_deep_check_jobs%rowtype;
  base integer;
  saved integer;
  current_document jsonb;
  checks jsonb;
  old_report jsonb;
  outcome text := p_error;
  is_partial boolean;
begin
  select * into job from public.wallet_deep_check_jobs where id = p_id and lease_id = p_lease
    and lease_until > statement_timestamp() for update;
  if not found then return false; end if;
  if outcome is null then
    if p_report->>'id' is distinct from job.id::text or p_report->>'address' is distinct from job.address
        or p_report->>'chain' is distinct from job.chain or jsonb_typeof(p_report->'complete') is distinct from 'boolean' then
      raise exception 'Invalid deep check result';
    end if;
    select current_version into base from public.wallet_cases where id = job.case_id and owner_id = job.owner_id for update;
    if not found then return false; end if;
    select document into current_document from public.wallet_case_versions where case_id = job.case_id and version = base;
    checks := coalesce(current_document->'deepChecks', '[]');
    select item into old_report from jsonb_array_elements(checks) item where item->>'id' = job.id::text;
    if found then
      saved := base;
      is_partial := not (old_report->>'complete')::boolean;
    elsif not exists (select 1 from jsonb_array_elements(current_document->'addresses') item
                    where item->>'address' = job.address and item->>'chain' = job.chain) then
      outcome := 'invalid_address';
    elsif jsonb_array_length(checks) >= 20 then
      outcome := 'deep_check_limit';
    else
      current_document := jsonb_set(current_document, '{deepChecks}', checks || jsonb_build_array(p_report));
      if octet_length(current_document::text) > 3 * 1024 * 1024 then
        outcome := 'case_size';
      else
        saved := public.commit_wallet_case(job.owner_id, 'system'::text, job.case_id, base, current_document);
        if saved <= 0 then raise exception 'Deep check case changed while locked'; end if;
        is_partial := not (p_report->>'complete')::boolean;
      end if;
    end if;
  end if;
  update public.wallet_deep_check_jobs set state = case when outcome is null then 'saved' else 'failed' end,
    error_code = outcome, version = saved, partial = is_partial, lease_id = null, lease_until = null, updated_at = now()
    where id = p_id;
  return true;
end;
$$;

create or replace function public.stop_wallet_deep_check(p_owner uuid, p_case uuid, p_id uuid)
returns text language plpgsql security invoker set search_path = '' as $$
declare job public.wallet_deep_check_jobs%rowtype;
  base integer;
  doc jsonb;
  stamp timestamptz := now();
begin
  select * into job from public.wallet_deep_check_jobs where id=p_id and owner_id=p_owner and case_id=p_case for update;
  if not found then return 'not_found'; end if;
  if job.state='stopped' then return 'stopped'; end if;
  if job.state in ('saved','failed') then return 'already_finished'; end if;
  select current_version into strict base from public.wallet_cases where id=p_case and owner_id=p_owner for update;
  select document into strict doc from public.wallet_case_versions where case_id=p_case and version=base;
  doc := jsonb_set(doc, '{stoppedChecks}', coalesce(doc->'stoppedChecks','[]') || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'id',p_id,'chain',job.chain,'address',job.address,'count',jsonb_array_length(job.checkpoint_rows),'stoppedAt',stamp,'historyPeriod',job.history_period
  ))));
  if public.commit_wallet_case(p_owner,'owner'::text,p_case,base,doc) <> base+1 then raise exception 'Case changed'; end if;
  update public.wallet_deep_check_jobs set state='stopped', partial=true, version=base+1,
    updated_at=stamp, lease_id=null, lease_until=null where id=p_id;
  return 'stopped';
end;
$$;

-- Changes only the header and writes one journal row (01-core-cases.md, «Дело»). Answers 'saved' or why not; a
-- refusal writes nothing. `rev` guards every change: a stale one is 'conflict' (core test 18).
-- close: a code of list version 2 and a reason; a suspicion code needs the conclusion saved in the current version
--   and is signed "approval: self" («одобрено автором»), an explained or accepted case needs evidence in it; refused
--   while a collection runs. reopen: a reason; the code leaves the header and stays in the journal; priority and the
--   deadline (1, 7 or 20 days by priority unless given). archive, restore: the storage mark, as before. A reason holds
--   no control character but the line feed (review F8), so its JSON stays within the 8 KiB of a row.
create function public.transition_case(p_owner uuid, p_actor text, p_case uuid, p_rev integer, p_action text, p_detail jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  prior public.wallet_cases%rowtype;
  document jsonb;
  reason text := pg_catalog.btrim(coalesce(p_detail->>'reason', ''));
  code text := p_detail->>'disposition';
  next_status text;
  next_priority text;
  next_due timestamptz;
  evidence integer;
begin
  if p_actor is distinct from 'owner' then return 'invalid_actor'; end if;
  if p_action is null or p_action not in ('close', 'reopen', 'archive', 'restore') then return 'invalid_action'; end if;
  select * into prior from public.wallet_cases where id = p_case and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if p_rev is distinct from prior.rev then return 'conflict'; end if;
  if (p_action = 'close' and (prior.status = 'closed' or prior.archived))
    or (p_action = 'reopen' and (prior.status <> 'closed' or prior.archived))
    or (p_action = 'archive' and prior.archived) or (p_action = 'restore' and not prior.archived) then
    return 'invalid_transition';
  end if;
  if p_action in ('close', 'reopen') and (pg_catalog.char_length(reason) not between 20 and 2000 or pg_catalog.octet_length(reason) > 6000
      or reason ~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f]') then
    return 'invalid_reason';
  end if;
  if p_action = 'close' then
    if code is null or code not in ('suspicion', 'other_unfair_practice', 'explained', 'accepted_practice',
        'false_positive_logic', 'false_positive_data', 'insufficient_data') then
      return 'invalid_disposition';
    end if;
    select v.document into document from public.wallet_case_versions v where v.case_id = p_case and v.version = prior.current_version;
    if code in ('suspicion', 'other_unfair_practice')
        and pg_catalog.btrim(coalesce(document->'conclusion'->>'text', '')) = '' then
      return 'needs_conclusion';
    end if;
    select count(*) into evidence from pg_catalog.jsonb_each(document) e
      where e.key in ('snapshots', 'deepChecks', 'paths') and pg_catalog.jsonb_typeof(e.value) = 'array' and pg_catalog.jsonb_array_length(e.value) > 0;
    if code in ('explained', 'accepted_practice') and evidence = 0 then return 'needs_evidence'; end if;
  end if;
  if p_action in ('close', 'archive') and exists (select 1 from public.wallet_deep_check_jobs
      where case_id = p_case and state in ('queued', 'collect', 'analyze', 'save')) then
    return 'collection_active';
  end if;
  if p_action = 'reopen' then
    next_priority := coalesce(p_detail->>'priority', prior.priority);
    if next_priority not in ('low', 'normal', 'high') then return 'invalid_priority'; end if;
    if p_detail->>'dueAt' is null then
      next_due := pg_catalog.date_trunc('minute', now()) + case next_priority
        when 'high' then interval '1 day' when 'normal' then interval '7 days' else interval '20 days' end;
    elsif p_detail->>'dueAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$' then
      return 'invalid_due';
    else
      begin
        next_due := (p_detail->>'dueAt')::timestamptz;
      exception when invalid_datetime_format or datetime_field_overflow then
        return 'invalid_due';
      end;
      if next_due <= now() or next_due > now() + interval '366 days' then return 'invalid_due'; end if;
    end if;
  end if;

  next_status := case p_action when 'close' then 'closed' when 'reopen' then 'in_work' else prior.status end;
  update public.wallet_cases set
    status = next_status,
    closed = case p_action when 'close' then true when 'reopen' then false else closed end,
    disposition = case p_action when 'close' then code when 'reopen' then null else disposition end,
    priority = coalesce(next_priority, priority),
    due_at = case p_action when 'reopen' then next_due when 'close' then null else due_at end,
    archived = case p_action when 'archive' then true when 'restore' then false else archived end,
    rev = rev + 1, updated_at = now()
  where id = p_case and owner_id = p_owner;
  perform public.core_audit(p_owner, p_actor, 'case.' || p_action, 'case', p_case::text, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'version', prior.current_version, 'rev', prior.rev + 1,
    'from', case when p_action in ('close', 'reopen') then prior.status end,
    'to', case when p_action in ('close', 'reopen') then next_status end,
    'disposition', case when p_action = 'close' then code end,
    'previousDisposition', case when p_action = 'reopen' then prior.disposition end,
    'codes', case when p_action = 'close' then 2 end,
    'approval', case when p_action = 'close' and code in ('suspicion', 'other_unfair_practice') then 'self' end,
    'reason', case when p_action in ('close', 'reopen') then reason end,
    'priority', next_priority,
    'dueAt', case when p_action = 'reopen' then pg_catalog.to_char(next_due at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end,
    'archived', case when p_action in ('archive', 'restore') then p_action = 'archive' end)));
  return 'saved';
end;
$$;

-- One row per export of a case version (C-23), written after the file is built, so a failed build writes none (review
-- F5): 'case.export' with the sums of what was given out (the manifest and the archive of a ZIP, the file otherwise)
-- when the stored sum of the version matches its text now; otherwise 'evidence.mismatch' and the file is not given out.
-- 'graph-pdf' is the report inside the graph (wave G2). Answers the state and the stored sum.
create function public.log_case_export(p_owner uuid, p_case uuid, p_version integer, p_format text, p_lang text, p_files jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  stored text;
  computed text;
  matches boolean;
begin
  if p_format is null or p_format not in ('pdf', 'csv', 'json', 'xlsx', 'zip', 'graph-pdf') or p_lang is null or p_lang not in ('ru', 'en') then
    raise exception using errcode = '22023', message = 'log_case_export: invalid format';
  end if;
  if pg_catalog.jsonb_typeof(p_files) is distinct from 'object'
      or (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_files) k)
        is distinct from (case when p_format = 'zip' then array['archiveSha256', 'manifestSha256'] else array['fileSha256'] end)
      or exists (select 1 from pg_catalog.jsonb_each(p_files) e
        where pg_catalog.jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') !~ '^[0-9a-f]{64}$') then
    raise exception using errcode = '22023', message = 'log_case_export: invalid file sums';
  end if;
  select v.sha256, public.core_sha256(v.document::text) into stored, computed
    from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id
    where v.case_id = p_case and v.version = p_version and c.owner_id = p_owner;
  if not found then return pg_catalog.jsonb_build_object('state', 'not_found'); end if;
  matches := stored is not null and stored = computed;
  perform public.core_audit(p_owner, 'owner', case when matches then 'case.export' else 'evidence.mismatch' end, 'case', p_case::text,
    case when matches
      then pg_catalog.jsonb_build_object('version', p_version, 'format', p_format, 'lang', p_lang, 'sha256', stored) || p_files
      else pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('version', p_version, 'format', p_format, 'lang', p_lang,
        'sha256', stored, 'computed', computed)) end);
  return pg_catalog.jsonb_build_object('state', case when matches then 'ok' else 'mismatch' end, 'sha256', stored);
end;
$$;

-- Rows of the owner's journal, newest first: of one object or all, before a sequence number, at most 500 a call
-- (the page shows 50). `at` is the exact text the hash covers.
create function public.read_core_audit(p_owner uuid, p_object_kind text, p_object_id text, p_action text, p_before bigint, p_limit integer)
returns table (seq bigint, at text, actor_kind text, actor_id uuid, action text, object_kind text, object_id text,
  detail text, detail_sha256 text, prev_hash text, hash text)
language sql stable security invoker set search_path = '' as $$
  select l.seq, pg_catalog.to_char(l.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), l.actor_kind, l.actor_id, l.action,
    l.object_kind, l.object_id, l.detail, l.detail_sha256, l.prev_hash, l.hash
  from public.core_audit_log l
  where l.owner_id = p_owner
    and (p_object_kind is null or (l.object_kind = p_object_kind and l.object_id = p_object_id))
    and (p_action is null or l.action = p_action)
    and (p_before is null or l.seq < p_before)
  order by l.seq desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
$$;

-- Walks the owner's chain from p_from, at most 2,000 rows a call: each row's number, link to the previous hash, sum of
-- its detail and own hash. 'brokenAt' is the number of the first row that does not hold (core test 6); 'next' is where
-- the next call starts.
create function public.verify_core_audit(p_owner uuid, p_from bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  r public.core_audit_log%rowtype;
  first_seq bigint := greatest(coalesce(p_from, 1), 1);
  checked integer := 0;
  expected_prev text;
  head_seq bigint;
  head_hash text;
  head jsonb;
begin
  select l.seq, l.hash into head_seq, head_hash from public.core_audit_log l where l.owner_id = p_owner order by l.seq desc limit 1;
  head := case when head_seq is null then null else pg_catalog.jsonb_build_object('seq', head_seq, 'hash', head_hash) end;
  if first_seq = 1 then
    expected_prev := pg_catalog.repeat('0', 64);
  else
    select l.hash into expected_prev from public.core_audit_log l where l.owner_id = p_owner and l.seq = first_seq - 1;
    if not found then
      return pg_catalog.jsonb_build_object('ok', false, 'checked', 0, 'brokenAt', first_seq - 1, 'head', head);
    end if;
  end if;
  for r in select * from public.core_audit_log l where l.owner_id = p_owner and l.seq >= first_seq order by l.seq limit 2000 loop
    if r.seq <> first_seq + checked or r.prev_hash <> expected_prev or r.detail_sha256 <> public.core_sha256(r.detail)
        or r.hash <> public.core_audit_hash(r) then
      return pg_catalog.jsonb_build_object('ok', false, 'checked', checked, 'brokenAt', first_seq + checked, 'head', head);
    end if;
    expected_prev := r.hash;
    checked := checked + 1;
  end loop;
  return pg_catalog.jsonb_build_object('ok', true, 'checked', checked,
    'next', case when head_seq is not null and first_seq + checked <= head_seq then first_seq + checked end, 'head', head);
end;
$$;

-- Read only, for the backup on the Mac (scripts/recovery/cases.py): the owner's case versions and saved reports whose
-- text no longer gives the stored sum. Nothing on the site calls it, so the server role gets no right to it.
create function public.verify_evidence_digests(p_owner uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'caseVersions', (select count(*) from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id
      where c.owner_id = p_owner),
    'reports', (select count(*) from public.wallet_reports r where r.owner_id = p_owner),
    'mismatches', coalesce((select pg_catalog.jsonb_agg(m.item order by m.item) from (
      select pg_catalog.jsonb_build_object('kind', 'case_version', 'id', v.case_id, 'version', v.version) as item
        from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id
        where c.owner_id = p_owner and v.sha256 is distinct from public.core_sha256(v.document::text)
      union all
      select pg_catalog.jsonb_build_object('kind', 'report', 'id', r.id)
        from public.wallet_reports r
        where r.owner_id = p_owner and r.stored_sha256 is distinct from public.core_sha256(r.report::text)) m), '[]'::jsonb))
$$;

-- Space: the journal is a part of 20 MiB; 'reserve' is the 450 MiB of the whole database up to which journal rows are
-- written. Every other cap and the trigger of cases are as in 20261217010000.
create or replace function public.core_space_caps() returns table(part text, cap bigint)
language sql stable security invoker set search_path = '' as $$
  values ('database', 400::bigint * 1048576), ('reserve', 450::bigint * 1048576), ('guest_copies', 60::bigint * 1048576),
    ('cases', 100::bigint * 1048576), ('cases_day', 20::bigint * 1048576), ('audit', 20::bigint * 1048576), ('other', 60::bigint * 1048576)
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

-- 'cases': the part and the 400 MiB mark (S2). 'reserve': the whole database stays under 450 MiB with p_added more.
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
  if p_part is distinct from 'cases' then
    raise exception using errcode = '22023', message = 'core_space_ok: unknown part';
  end if;
  select bool_and(s.bytes + greatest(coalesce(p_added, 0), 0) <= s.cap) into fits
    from public.core_space() s where s.part in ('database', p_part);
  return coalesce(fits, false);
end;
$$;

revoke all on function public.core_sha256(text), public.core_audit_hash(public.core_audit_log), public.core_audit_chain(),
  public.core_audit_append_only(), public.core_audit(uuid, text, text, text, text, jsonb), public.core_evidence_digest(),
  public.commit_wallet_case(uuid, text, uuid, integer, jsonb), public.transition_case(uuid, text, uuid, integer, text, jsonb),
  public.log_case_export(uuid, uuid, integer, text, text, jsonb), public.read_core_audit(uuid, text, text, text, bigint, integer),
  public.verify_core_audit(uuid, bigint), public.verify_evidence_digests(uuid) from public, anon, authenticated;
revoke all on function public.verify_evidence_digests(uuid) from service_role;
grant execute on function public.core_sha256(text), public.core_audit_hash(public.core_audit_log),
  public.core_audit(uuid, text, text, text, text, jsonb), public.commit_wallet_case(uuid, text, uuid, integer, jsonb),
  public.transition_case(uuid, text, uuid, integer, text, jsonb), public.log_case_export(uuid, uuid, integer, text, text, jsonb),
  public.read_core_audit(uuid, text, text, text, bigint, integer), public.verify_core_audit(uuid, bigint) to service_role;

commit;
