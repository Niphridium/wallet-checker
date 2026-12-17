-- Wave C1 «Доказуемые дела», migration 2 of 2: the removing one (plan.md, C1; ADR-003). The owner applies it only
-- after the release is live and its PT checks have passed: there is no way back from it but forward or a backup.
-- Its name sorts after every adding migration of the night, so it runs after all of them (docs/RELEASE.ru.md, step 6).
-- 1. Cases whose `closed` the previous release changed without `status` (between migration 1 and the deploy) get the
--    status it left, the code 'not_recorded' when closed, and one 'legacy.*' journal row each with the actor 'system'.
-- 2. `closed` becomes a column computed from `status`, so old readers keep working; both guards read `status`, because
--    a computed column is not yet computed in a before trigger (finding F-07).
-- 3. Removed: transition_wallet_case with its lease check and its full copy of the document per status change, the
--    4-argument commit_wallet_case, and wallet_case_stream_leases with its trigger. Old `lifecycle_action` values stay.
-- 4. The journal becomes the only way to change a case (security review of C1, F3): a change of the header (status,
--    disposition, archived, priority, due_at, current_version), a new case and a new version need a journal row about
--    that case from the same transaction. Checked at commit, so the row may come after the change. Only now, because
--    the previous release changed cases without rows until the deploy.
-- 5. The site stores no issued ZIP since C1 (review F5): the server role keeps reading the old ones and adds none.
begin;

insert into public.core_audit_log (owner_id, actor_kind, action, object_kind, object_id, detail)
select c.owner_id, 'system', case when c.closed then 'legacy.close' else 'legacy.reopen' end, 'case', c.id::text,
  pg_catalog.jsonb_build_object('source', 'previous_release', 'version', c.current_version, 'from', c.status,
    'to', case when c.closed then 'closed' else 'in_work' end)::text
from public.wallet_cases c
where c.closed <> (c.status = 'closed')
order by c.owner_id, c.updated_at, c.id;
update public.wallet_cases set status = case when closed then 'closed' else 'in_work' end,
  disposition = case when closed then 'not_recorded' end, due_at = case when closed then null else due_at end, rev = rev + 1
  where closed <> (status = 'closed');

-- transition_case without `closed`: the database computes it now.
create or replace function public.transition_case(p_owner uuid, p_actor text, p_case uuid, p_rev integer, p_action text, p_detail jsonb)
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

alter table public.wallet_cases drop column closed;
alter table public.wallet_cases add column closed boolean generated always as (status = 'closed') stored;

-- A closed or archived case takes no new deep check.
create or replace function public.guard_wallet_case_collection() returns trigger language plpgsql
security invoker set search_path = '' as $$
declare parent public.wallet_cases%rowtype;
begin
  select * into strict parent from public.wallet_cases where id = new.case_id and owner_id = new.owner_id for update;
  if parent.status = 'closed' or parent.archived then raise exception using errcode = 'WC423', message = 'case_locked'; end if;
  return new;
end;
$$;

-- A closed or archived case takes no new version, unless the same update also changes its status or the mark.
create or replace function public.guard_wallet_case_version() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
  if (old.status = 'closed' or old.archived) and new.status = old.status and new.archived = old.archived then
    raise exception using errcode = 'WC423', message = 'case_locked';
  end if;
  return new;
end;
$$;

drop function public.transition_wallet_case(uuid, uuid, integer, text);
drop function public.commit_wallet_case(uuid, uuid, integer, jsonb);
drop table public.wallet_case_stream_leases;

-- At commit: the changed case has a journal row from this transaction (core_audit_log.xact). The table owner (a
-- migration, or cases.py restoring a backup) is not held to it, as in core_audit_chain.
create function public.core_case_journaled() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  table_owner boolean;
  case_id uuid;
begin
  select pg_catalog.pg_get_userbyid(c.relowner) = current_user into table_owner from pg_catalog.pg_class c where c.oid = tg_relid;
  if table_owner then return null; end if;
  -- Two statements, because PL/pgSQL checks every field an expression names.
  if tg_table_name = 'wallet_cases' then
    case_id := new.id;
  else
    case_id := new.case_id;
  end if;
  if not exists (select 1 from public.wallet_cases c join public.core_audit_log l on l.owner_id = c.owner_id
      where c.id = case_id and l.object_kind = 'case' and l.object_id = case_id::text and l.xact = pg_catalog.pg_current_xact_id()) then
    raise exception using errcode = 'WC428', message = 'case_change_unjournaled';
  end if;
  return null;
end;
$$;
create constraint trigger wallet_cases_journaled_insert after insert on public.wallet_cases
  deferrable initially deferred for each row execute function public.core_case_journaled();
create constraint trigger wallet_cases_journaled_update
  after update of status, disposition, archived, priority, due_at, current_version on public.wallet_cases
  deferrable initially deferred for each row
  when (old.status is distinct from new.status or old.disposition is distinct from new.disposition or old.archived is distinct from new.archived
    or old.priority is distinct from new.priority or old.due_at is distinct from new.due_at or old.current_version is distinct from new.current_version)
  execute function public.core_case_journaled();
create constraint trigger wallet_case_versions_journaled after insert on public.wallet_case_versions
  deferrable initially deferred for each row execute function public.core_case_journaled();
revoke all on function public.core_case_journaled() from public, anon, authenticated;

revoke insert on public.wallet_case_packages from service_role;

commit;
