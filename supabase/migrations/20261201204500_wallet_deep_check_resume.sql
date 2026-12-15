alter table public.wallet_deep_check_jobs
  add column resume_of uuid references public.wallet_deep_check_jobs(id),
  add column history_cutoff timestamptz not null default now(),
  add column history_cursor jsonb;
update public.wallet_deep_check_jobs set history_cutoff=created_at;
create unique index wallet_deep_check_continuation on public.wallet_deep_check_jobs(resume_of)
  where resume_of is not null and state <> 'failed';

-- Both pieces describe the same confirmed page. Never expose provider state through the list API.
create function public.save_wallet_history_page(p_id uuid, p_lease uuid, p_step integer, p_rows jsonb, p_cursor jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not public.checkpoint_wallet_deep_check(p_id,p_lease,p_step,p_rows) then return false; end if;
  update public.wallet_deep_check_jobs set history_cursor=p_cursor where id=p_id and checkpoint_step=p_step;
  return true;
end;
$$;

create or replace function public.clear_finished_wallet_checkpoint() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
  new.checkpoint_rows := '[]';
  new.history_cursor := null;
  return new;
end;
$$;

create function public.resume_wallet_deep_check(p_owner uuid, p_case uuid, p_source uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare source public.wallet_deep_check_jobs%rowtype;
  child uuid;
  child_version integer;
  result jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,66));
  select * into source from public.wallet_deep_check_jobs where id=p_source and case_id=p_case and owner_id=p_owner;
  if not found then return '{"error":"not_found"}'; end if;
  if source.state <> 'stopped' then return '{"error":"not_stopped"}'; end if;
  select id,version into child,child_version from public.wallet_deep_check_jobs where resume_of=p_source and state <> 'failed';
  if found then return jsonb_build_object('id',child,'version',child_version); end if;
  child := gen_random_uuid();
  result := public.enqueue_wallet_deep_checks(p_owner,p_case,jsonb_build_array(jsonb_build_object('id',child,'address',source.address)));
  if result ? 'error' then return result; end if;
  update public.wallet_deep_check_jobs set resume_of=p_source, checkpoint_step=source.checkpoint_step,
    checkpoint_rows=source.checkpoint_rows, history_cutoff=source.history_cutoff, history_cursor=source.history_cursor
    where id=child;
  return jsonb_build_object('id',child);
end;
$$;
revoke all on function public.resume_wallet_deep_check(uuid,uuid,uuid),
  public.save_wallet_history_page(uuid,uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.resume_wallet_deep_check(uuid,uuid,uuid),
  public.save_wallet_history_page(uuid,uuid,integer,jsonb,jsonb) to service_role;
