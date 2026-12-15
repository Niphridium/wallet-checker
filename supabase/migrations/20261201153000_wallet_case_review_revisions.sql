alter table public.wallet_case_reviews
  add column prior_review_id uuid references public.wallet_case_reviews(id) on delete cascade,
  add column revision_note text,
  add constraint wallet_case_review_revision_pair check (
    (prior_review_id is null and revision_note is null)
    or (prior_review_id is not null and revision_note is not null and length(btrim(revision_note)) between 1 and 2000)
  );

create unique index wallet_case_review_active_revision on public.wallet_case_reviews (prior_review_id)
  where revoked_at is null and prior_review_id is not null;
create index wallet_case_reviews_inbox_pending_bound on public.wallet_case_reviews (reviewer_id, created_at desc, id desc)
  where revoked_at is null and status = 'pending' and prior_review_id is not null;

create function public.resubmit_wallet_case_review(
  p_owner uuid, p_case uuid, p_review uuid, p_version integer, p_prior uuid, p_note text
)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  previous public.wallet_case_reviews%rowtype;
  assigned public.wallet_case_reviews%rowtype;
  result text;
begin
  perform 1 from public.wallet_cases c where c.id = p_case and c.owner_id = p_owner for update;
  if not found then return 'not_found'; end if;

  select * into assigned from public.wallet_case_reviews r where r.id = p_review;
  if found then
    if assigned.owner_id = p_owner and assigned.case_id = p_case and assigned.case_version = p_version
      and assigned.prior_review_id = p_prior and assigned.revision_note = p_note then return 'saved'; end if;
    return 'conflict';
  end if;

  select * into previous from public.wallet_case_reviews r
    where r.id = p_prior and r.case_id = p_case and r.owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if previous.revoked_at is not null or previous.status <> 'changes_requested' or previous.reviewer_id is null
    or p_version <= previous.case_version or p_note is null or length(btrim(p_note)) not between 1 and 2000
    or exists (select 1 from public.wallet_case_reviews r where r.prior_review_id = p_prior and r.revoked_at is null)
    then return 'conflict'; end if;

  result := public.start_wallet_case_review(p_owner, p_case, p_review, p_version, previous.reviewer_email);
  if result <> 'saved' then return result; end if;
  update public.wallet_case_reviews
    set prior_review_id = p_prior, revision_note = p_note, reviewer_id = previous.reviewer_id
    where id = p_review;
  return 'saved';
end;
$$;

revoke all on function public.resubmit_wallet_case_review(uuid, uuid, uuid, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.resubmit_wallet_case_review(uuid, uuid, uuid, integer, uuid, text) to service_role;

create or replace function public.update_wallet_case_review(p_review uuid, p_actor uuid, p_email text, p_action text, p_note text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  row public.wallet_case_reviews%rowtype;
begin
  select * into row from public.wallet_case_reviews r where r.id = p_review for update;
  if not found then return 'not_found'; end if;
  if p_action = 'revoke' and row.owner_id = p_actor then
    update public.wallet_case_reviews set revoked_at = now() where id = p_review and revoked_at is null;
    return 'saved';
  end if;
  if row.owner_id = p_actor or row.revoked_at is not null or
    (case when row.decided_at is not null or row.prior_review_id is not null
      then row.reviewer_id is distinct from p_actor
      else row.reviewer_email is distinct from p_email
    end) then return 'not_found'; end if;
  if p_action not in ('approved', 'changes_requested') or p_note is null then return 'conflict'; end if;
  if row.status <> 'pending' then
    if row.status = p_action and row.decision_note = p_note then return 'saved'; end if;
    return 'conflict';
  end if;
  update public.wallet_case_reviews set status = p_action, decision_note = p_note, reviewer_id = p_actor, decided_at = now()
    where id = p_review;
  return 'saved';
end;
$$;

create or replace function public.list_wallet_case_review_inbox(
  p_actor uuid, p_email text, p_status text, p_query text, p_offset integer
)
returns table (
  id uuid, case_version integer, title text, status text, created_at timestamptz, decided_at timestamptz, chains text[]
)
language sql stable security invoker set search_path = '' as $$
  with assigned as (
    select r.id, r.case_id, r.case_version, r.status, r.created_at, r.decided_at
    from public.wallet_case_reviews r
    where r.revoked_at is null and r.owner_id <> p_actor and r.status = 'pending'
      and ((r.prior_review_id is null and r.reviewer_email = p_email)
        or (r.prior_review_id is not null and r.reviewer_id = p_actor))
    union all
    select r.id, r.case_id, r.case_version, r.status, r.created_at, r.decided_at
    from public.wallet_case_reviews r
    where r.revoked_at is null and r.owner_id <> p_actor and r.status in ('approved', 'changes_requested') and r.reviewer_id = p_actor
  ),
  page as (
    select a.*, v.document
    from assigned a
    join public.wallet_case_versions v on v.case_id = a.case_id and v.version = a.case_version
    where (p_status is null or a.status = p_status)
      and (p_query is null or strpos(lower(v.document->>'title'), lower(p_query)) > 0)
    order by a.created_at desc, a.id desc
    limit 21 offset greatest(0, least(20000, coalesce(p_offset, 0)))
  )
  select p.id, p.case_version, p.document->>'title', p.status, p.created_at, p.decided_at,
    array(select distinct item->>'chain'
      from jsonb_array_elements(
        case when jsonb_typeof(p.document#>'{conclusion,citations}') = 'array'
          then p.document#>'{conclusion,citations}' else '[]'::jsonb end
      ) as mapped(item)
      where item->>'chain' in ('tron', 'bitcoin')
      order by item->>'chain')
  from page p
  order by p.created_at desc, p.id desc;
$$;
