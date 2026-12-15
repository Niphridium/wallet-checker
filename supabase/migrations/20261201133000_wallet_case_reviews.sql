create table public.wallet_case_reviews (
  id uuid primary key,
  case_id uuid not null,
  case_version integer not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  reviewer_email text not null check (length(reviewer_email) between 3 and 254),
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'approved', 'changes_requested')),
  decision_note text check (length(decision_note) between 1 and 2000),
  decided_at timestamptz,
  reviewer_id uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  foreign key (case_id, case_version) references public.wallet_case_versions(case_id, version) on delete cascade,
  check ((status = 'pending') = (decided_at is null))
);
create unique index wallet_case_reviews_open_version
  on public.wallet_case_reviews(case_id, case_version) where revoked_at is null;
create index wallet_case_reviews_owner_case on public.wallet_case_reviews(owner_id, case_id, created_at desc);

alter table public.wallet_case_reviews enable row level security;
revoke all on public.wallet_case_reviews from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_case_reviews to service_role;

create function public.start_wallet_case_review(p_owner uuid, p_case uuid, p_review uuid, p_version integer, p_email text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  latest integer;
  pinned jsonb;
  current_conclusion jsonb;
  prior public.wallet_case_reviews%rowtype;
begin
  select c.current_version into latest from public.wallet_cases c
    where c.id = p_case and c.owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  select * into prior from public.wallet_case_reviews r where r.id = p_review;
  if found then
    if prior.owner_id = p_owner and prior.case_id = p_case and prior.case_version = p_version
      and prior.reviewer_email = p_email then return 'saved'; end if;
    return 'conflict';
  end if;

  select v.document->'conclusion' into pinned from public.wallet_case_versions v
    where v.case_id = p_case and v.version = p_version;
  select v.document->'conclusion' into current_conclusion from public.wallet_case_versions v
    where v.case_id = p_case and v.version = latest;
  if pinned is null or (pinned->>'savedInVersion') is distinct from p_version::text
    or pinned is distinct from current_conclusion then return 'conflict'; end if;
  insert into public.wallet_case_reviews(id, case_id, case_version, owner_id, reviewer_email)
    values (p_review, p_case, p_version, p_owner, p_email) on conflict do nothing;
  return case when found then 'saved' else 'conflict' end;
end;
$$;

create function public.update_wallet_case_review(p_review uuid, p_actor uuid, p_email text, p_action text, p_note text)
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
    (row.reviewer_email is distinct from p_email and row.reviewer_id is distinct from p_actor)
    or (row.decided_at is not null and row.reviewer_id is distinct from p_actor) then return 'not_found'; end if;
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

revoke all on function public.start_wallet_case_review(uuid, uuid, uuid, integer, text),
  public.update_wallet_case_review(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.start_wallet_case_review(uuid, uuid, uuid, integer, text),
  public.update_wallet_case_review(uuid, uuid, text, text, text) to service_role;
