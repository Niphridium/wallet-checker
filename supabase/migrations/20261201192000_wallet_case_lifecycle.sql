alter table public.wallet_cases
  add column closed boolean not null default false,
  add column archived boolean not null default false;

alter table public.wallet_case_versions add column lifecycle_action text
  check (lifecycle_action in ('close','reopen','archive','restore'));

-- A legacy streaming check runs for at most 120 seconds. Keep its lease past the function timeout.
create table public.wallet_case_stream_leases (
  id uuid primary key,
  case_id uuid not null references public.wallet_cases(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '3 minutes')
);
create index wallet_case_stream_leases_case on public.wallet_case_stream_leases(case_id, expires_at);
alter table public.wallet_case_stream_leases enable row level security;
revoke all on public.wallet_case_stream_leases from public, anon, authenticated;
grant select, insert, delete on public.wallet_case_stream_leases to service_role;

create function public.guard_wallet_case_collection() returns trigger language plpgsql
security invoker set search_path = '' as $$
declare parent public.wallet_cases%rowtype;
begin
  select * into strict parent from public.wallet_cases where id = new.case_id and owner_id = new.owner_id for update;
  if parent.closed or parent.archived then raise exception using errcode = 'WC423', message = 'case_locked'; end if;
  if tg_table_name = 'wallet_case_stream_leases' then
    delete from public.wallet_case_stream_leases where case_id = new.case_id and expires_at <= clock_timestamp();
  end if;
  return new;
end;
$$;
create trigger guard_wallet_case_job before insert on public.wallet_deep_check_jobs
  for each row execute function public.guard_wallet_case_collection();
create trigger guard_wallet_case_review before insert on public.wallet_case_reviews
  for each row execute function public.guard_wallet_case_collection();
create trigger guard_wallet_case_stream before insert on public.wallet_case_stream_leases
  for each row execute function public.guard_wallet_case_collection();

create function public.guard_wallet_case_version() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
  if (old.closed or old.archived) and new.closed = old.closed and new.archived = old.archived then
    raise exception using errcode = 'WC423', message = 'case_locked';
  end if;
  return new;
end;
$$;
create trigger guard_wallet_case_version before update of current_version on public.wallet_cases
  for each row execute function public.guard_wallet_case_version();

create function public.transition_wallet_case(p_owner uuid, p_case uuid, p_base integer, p_action text)
returns text language plpgsql security invoker set search_path = '' as $$
declare prior public.wallet_cases%rowtype;
begin
  select * into prior from public.wallet_cases where id = p_case and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if p_action is null or p_action not in ('close','reopen','archive','restore') then return 'invalid_action'; end if;
  if prior.current_version <> p_base then
    if prior.current_version = p_base + 1 and exists (
      select 1 from public.wallet_case_versions where case_id = p_case and version = prior.current_version and lifecycle_action = p_action
    ) then return 'saved'; end if;
    return 'conflict';
  end if;
  if (p_action = 'close' and (prior.closed or prior.archived))
    or (p_action = 'reopen' and (not prior.closed or prior.archived))
    or (p_action = 'archive' and prior.archived) or (p_action = 'restore' and not prior.archived)
  then return 'invalid_transition'; end if;
  if p_action in ('close','archive') and (
    exists (select 1 from public.wallet_deep_check_jobs where case_id = p_case and state in ('queued','collect','analyze','save'))
    or exists (select 1 from public.wallet_case_stream_leases where case_id = p_case and expires_at > clock_timestamp())
  ) then return 'collection_active'; end if;

  update public.wallet_cases set
    closed = case p_action when 'close' then true when 'reopen' then false else closed end,
    archived = case p_action when 'archive' then true when 'restore' then false else archived end,
    current_version = prior.current_version + 1, updated_at = now()
    where id = p_case;
  insert into public.wallet_case_versions(case_id, version, document, lifecycle_action)
    select p_case, prior.current_version + 1, document, p_action from public.wallet_case_versions
    where case_id = p_case and version = prior.current_version;
  if not found then raise exception 'Missing case version'; end if;
  return 'saved';
end;
$$;

revoke all on function public.guard_wallet_case_collection(), public.guard_wallet_case_version(),
  public.transition_wallet_case(uuid,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.transition_wallet_case(uuid,uuid,integer,text) to service_role;
