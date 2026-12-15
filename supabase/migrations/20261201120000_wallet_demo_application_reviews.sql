create table public.wallet_demo_application_reviews (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  application_id text not null check (application_id ~ '^DEMO-(KYC|KYB)-[0-9]{3}$'),
  revision integer not null check (revision > 0),
  status text not null check (status in ('reviewing', 'waiting', 'approved', 'rejected')),
  action text not null check (action in ('start', 'request_info', 'receive_demo', 'approve', 'reject', 'reopen')),
  reason text not null check (reason in ('accepted_for_review', 'missing_evidence', 'clarify_details', 'demo_reply',
    'checks_complete', 'details_unresolved', 'evidence_insufficient', 'second_review')),
  evidence_received boolean not null,
  reviewed_at timestamptz not null default clock_timestamp(),
  unique (owner_id, application_id, revision)
);

alter table public.wallet_demo_application_reviews enable row level security;
revoke all on public.wallet_demo_application_reviews from public, anon, authenticated, service_role;
grant select on public.wallet_demo_application_reviews to authenticated;
grant select, insert on public.wallet_demo_application_reviews to service_role;
create policy wallet_demo_application_reviews_owner_read on public.wallet_demo_application_reviews
  for select to authenticated using (owner_id = (select auth.uid()));

create function public.latest_wallet_demo_reviews(p_owner uuid)
returns table (application_id text, revision integer, status text, evidence_received boolean, reviewed_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select distinct on (r.application_id) r.application_id, r.revision, r.status, r.evidence_received, r.reviewed_at
  from public.wallet_demo_application_reviews r where r.owner_id = p_owner
  order by r.application_id, r.revision desc;
$$;

create function public.record_wallet_demo_review(p_owner uuid, p_application text, p_id uuid, p_expected integer,
  p_status text, p_action text, p_reason text, p_evidence_received boolean)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  previous public.wallet_demo_application_reviews%rowtype;
  latest integer;
  inserted uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text || ':' || p_application, 67));
  select * into previous from public.wallet_demo_application_reviews where owner_id = p_owner and id = p_id;
  if found then
    if previous.application_id = p_application and previous.revision = p_expected + 1
      and previous.action = p_action and previous.reason = p_reason then return 'saved'; end if;
    return 'conflict';
  end if;
  select coalesce(max(revision), 0) into latest from public.wallet_demo_application_reviews
    where owner_id = p_owner and application_id = p_application;
  if latest is distinct from p_expected then return 'conflict'; end if;

  insert into public.wallet_demo_application_reviews(id, owner_id, application_id, revision, status, action, reason, evidence_received)
    values (p_id, p_owner, p_application, latest + 1, p_status, p_action, p_reason, p_evidence_received)
    on conflict (id) do nothing returning id into inserted;
  return case when inserted is null then 'conflict' else 'saved' end;
end;
$$;

revoke all on function public.latest_wallet_demo_reviews(uuid),
  public.record_wallet_demo_review(uuid, text, uuid, integer, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.latest_wallet_demo_reviews(uuid),
  public.record_wallet_demo_review(uuid, text, uuid, integer, text, text, text, boolean) to service_role;
