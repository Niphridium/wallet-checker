create index wallet_case_reviews_inbox_pending on public.wallet_case_reviews (reviewer_email, created_at desc, id desc)
  where revoked_at is null and status = 'pending';
create index wallet_case_reviews_inbox_completed on public.wallet_case_reviews (reviewer_id, created_at desc, id desc)
  where revoked_at is null and status in ('approved', 'changes_requested');

-- p_email comes from the authenticated user's confirmed account.
create function public.list_wallet_case_review_inbox(
  p_actor uuid, p_email text, p_status text, p_query text, p_offset integer
)
returns table (
  id uuid, case_version integer, title text, status text, created_at timestamptz, decided_at timestamptz, chains text[]
)
language sql stable security invoker set search_path = '' as $$
  with assigned as (
    select r.id, r.case_id, r.case_version, r.status, r.created_at, r.decided_at
    from public.wallet_case_reviews r
    where r.revoked_at is null and r.owner_id <> p_actor and r.status = 'pending' and r.reviewer_email = p_email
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

revoke all on function public.list_wallet_case_review_inbox(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.list_wallet_case_review_inbox(uuid, text, text, text, integer) to service_role;
