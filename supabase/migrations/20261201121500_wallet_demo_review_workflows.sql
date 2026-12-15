create table public.wallet_demo_review_workflows (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('kyc', 'kyb')),
  version integer not null check (version > 0),
  steps text[] not null check (cardinality(steps) = 3 and (
    (kind = 'kyc' and steps @> array['identity', 'details', 'address']) or
    (kind = 'kyb' and steps @> array['registry', 'representative', 'ownership'])
  )),
  created_at timestamptz not null default clock_timestamp(),
  unique (owner_id, kind, version)
);

alter table public.wallet_demo_review_workflows enable row level security;
revoke all on public.wallet_demo_review_workflows from public, anon, authenticated, service_role;
grant select on public.wallet_demo_review_workflows to authenticated;
grant select, insert on public.wallet_demo_review_workflows to service_role;
create policy wallet_demo_review_workflows_owner_read on public.wallet_demo_review_workflows
  for select to authenticated using (owner_id = (select auth.uid()));

alter table public.wallet_demo_application_reviews
  add column workflow_version integer not null default 0 check (workflow_version >= 0),
  add column confirmed_steps text[] not null default '{}' check (cardinality(confirmed_steps) <= 3),
  add column step_id text check (step_id in ('identity', 'details', 'address', 'registry', 'representative', 'ownership')),
  drop constraint wallet_demo_application_reviews_action_check,
  drop constraint wallet_demo_application_reviews_reason_check,
  add constraint wallet_demo_application_reviews_action_check check (action in ('start', 'request_info', 'receive_demo', 'confirm_step', 'approve', 'reject', 'reopen')),
  add constraint wallet_demo_application_reviews_reason_check check (reason in ('accepted_for_review', 'missing_evidence', 'clarify_details', 'demo_reply',
    'step_verified', 'checks_complete', 'details_unresolved', 'evidence_insufficient', 'second_review')),
  add constraint wallet_demo_application_reviews_step_check check ((step_id is not null) = (action = 'confirm_step'));

create function public.save_wallet_demo_workflow(p_owner uuid, p_kind text, p_id uuid, p_expected integer, p_steps text[])
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  prior public.wallet_demo_review_workflows%rowtype;
  latest integer;
  inserted integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text || ':' || p_kind, 68));
  select * into prior from public.wallet_demo_review_workflows where owner_id = p_owner and id = p_id;
  if found then
    if prior.kind = p_kind and prior.version = p_expected + 1 and prior.steps = p_steps then return prior.version; end if;
    return 0;
  end if;
  select coalesce(max(version), 0) into latest from public.wallet_demo_review_workflows where owner_id = p_owner and kind = p_kind;
  if latest is distinct from p_expected then return 0; end if;
  insert into public.wallet_demo_review_workflows(id, owner_id, kind, version, steps)
    values (p_id, p_owner, p_kind, latest + 1, p_steps)
    on conflict (id) do nothing returning version into inserted;
  return coalesce(inserted, 0);
end;
$$;

drop function public.record_wallet_demo_review(uuid, text, uuid, integer, text, text, text, boolean);
create function public.record_wallet_demo_review(p_owner uuid, p_application text, p_id uuid, p_expected integer,
  p_status text, p_action text, p_reason text, p_evidence_received boolean, p_workflow_version integer default 0,
  p_steps text[] default '{}', p_step text default null)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  review_kind text := lower(split_part(p_application, '-', 2));
  previous public.wallet_demo_application_reviews%rowtype;
  latest public.wallet_demo_application_reviews%rowtype;
  pinned integer;
  inserted uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text || ':' || review_kind, 68));
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text || ':' || p_application, 67));
  select * into previous from public.wallet_demo_application_reviews where owner_id = p_owner and id = p_id;
  if found then
    if previous.application_id = p_application and previous.revision = p_expected + 1 and previous.action = p_action
      and previous.reason = p_reason and previous.workflow_version = p_workflow_version
      and previous.step_id is not distinct from p_step then return 'saved'; end if;
    return 'conflict';
  end if;
  select * into latest from public.wallet_demo_application_reviews where owner_id = p_owner and application_id = p_application
    order by revision desc limit 1;
  if coalesce(latest.revision, 0) is distinct from p_expected then return 'conflict'; end if;
  if latest.revision is null then
    select coalesce(max(version), 0) into pinned from public.wallet_demo_review_workflows w where w.owner_id = p_owner and w.kind = review_kind;
  else
    pinned := latest.workflow_version;
  end if;
  if pinned is distinct from p_workflow_version then return 'conflict'; end if;

  insert into public.wallet_demo_application_reviews(id, owner_id, application_id, revision, status, action, reason,
    evidence_received, workflow_version, confirmed_steps, step_id)
    values (p_id, p_owner, p_application, p_expected + 1, p_status, p_action, p_reason, p_evidence_received, pinned, p_steps, p_step)
    on conflict (id) do nothing returning id into inserted;
  return case when inserted is null then 'conflict' else 'saved' end;
end;
$$;

revoke all on function public.save_wallet_demo_workflow(uuid, text, uuid, integer, text[]),
  public.record_wallet_demo_review(uuid, text, uuid, integer, text, text, text, boolean, integer, text[], text) from public, anon, authenticated;
grant execute on function public.save_wallet_demo_workflow(uuid, text, uuid, integer, text[]),
  public.record_wallet_demo_review(uuid, text, uuid, integer, text, text, text, boolean, integer, text[], text) to service_role;
