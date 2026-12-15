create table public.wallet_cases (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  current_version integer not null check (current_version > 0),
  updated_at timestamptz not null default now()
);

create table public.wallet_case_versions (
  case_id uuid not null references public.wallet_cases(id) on delete cascade,
  version integer not null check (version > 0),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  created_at timestamptz not null default now(),
  primary key (case_id, version)
);

create index wallet_cases_owner_updated on public.wallet_cases (owner_id, updated_at desc);

alter table public.wallet_cases enable row level security;
alter table public.wallet_case_versions enable row level security;
revoke all on public.wallet_cases, public.wallet_case_versions from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_cases to service_role;
grant select, insert on public.wallet_case_versions to service_role;

-- Success returns the saved version. A negative version reports a conflict; zero hides missing and foreign cases.
create function public.commit_wallet_case(p_owner uuid, p_case uuid, p_base integer, p_document jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  prior integer;
  next_version integer;
begin
  if p_base = 0 then
    insert into public.wallet_cases(id, owner_id, title, current_version)
    values (p_case, p_owner, p_document->>'title', 1)
    on conflict (id) do nothing
    returning current_version into next_version;
    if not found then
      select current_version into prior from public.wallet_cases
        where id = p_case and owner_id = p_owner;
      return coalesce(prior, 0);
    end if;
  else
    select current_version into prior from public.wallet_cases
      where id = p_case and owner_id = p_owner for update;
    if not found then return 0; end if;
    if prior <> p_base then return -prior; end if;
    next_version := prior + 1;
    update public.wallet_cases set title = p_document->>'title',
      current_version = next_version, updated_at = now()
      where id = p_case and owner_id = p_owner;
  end if;

  insert into public.wallet_case_versions(case_id, version, document)
  values (p_case, next_version, p_document);
  return next_version;
end;
$$;

revoke all on function public.commit_wallet_case(uuid, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.commit_wallet_case(uuid, uuid, integer, jsonb) to service_role;
