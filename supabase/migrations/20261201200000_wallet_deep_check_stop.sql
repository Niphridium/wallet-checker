alter table public.wallet_deep_check_jobs
  drop constraint wallet_deep_check_jobs_state_check,
  add constraint wallet_deep_check_jobs_state_check
    check (state in ('queued','collect','analyze','save','saved','failed','stopped')),
  add column checkpoint_step integer not null default 0,
  add column checkpoint_rows jsonb not null default '[]' check (jsonb_typeof(checkpoint_rows) = 'array'),
  add column checkpoint_count integer generated always as (jsonb_array_length(checkpoint_rows)) stored;

-- The completed report already contains its evidence. A stopped job owns its frozen page data.
create function public.clear_finished_wallet_checkpoint() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
  new.checkpoint_rows := '[]';
  return new;
end;
$$;
create trigger clear_finished_wallet_checkpoint before update of state on public.wallet_deep_check_jobs
  for each row when (new.state = 'saved') execute function public.clear_finished_wallet_checkpoint();
revoke all on function public.clear_finished_wallet_checkpoint() from public, anon, authenticated;

-- A page belongs to a single live lease. Retrying a scan cannot replace a later checkpoint with an earlier page.
create function public.checkpoint_wallet_deep_check(p_id uuid, p_lease uuid, p_step integer, p_rows jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare job public.wallet_deep_check_jobs%rowtype;
begin
  select * into job from public.wallet_deep_check_jobs where id=p_id and lease_id=p_lease
    and state='collect' and lease_until > clock_timestamp() for update;
  if not found then return false; end if;
  if p_step is null or p_step not between 1 and 6 or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) > (case when job.chain='tron' then 800 else 100 end)
  then raise exception 'Invalid collection checkpoint'; end if;
  if p_step >= job.checkpoint_step then
    update public.wallet_deep_check_jobs set checkpoint_step=p_step, checkpoint_rows=p_rows, updated_at=now() where id=p_id;
  end if;
  return true;
end;
$$;

create function public.stop_wallet_deep_check(p_owner uuid, p_case uuid, p_id uuid)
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
  doc := jsonb_set(doc, '{stoppedChecks}', coalesce(doc->'stoppedChecks','[]') || jsonb_build_array(jsonb_build_object(
    'id',p_id,'chain',job.chain,'address',job.address,'count',jsonb_array_length(job.checkpoint_rows),'stoppedAt',stamp
  )));
  if public.commit_wallet_case(p_owner,p_case,base,doc) <> base+1 then raise exception 'Case changed'; end if;
  update public.wallet_deep_check_jobs set state='stopped', partial=true, version=base+1,
    updated_at=stamp, lease_id=null, lease_until=null where id=p_id;
  return 'stopped';
end;
$$;

revoke all on function public.checkpoint_wallet_deep_check(uuid,uuid,integer,jsonb),
  public.stop_wallet_deep_check(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.checkpoint_wallet_deep_check(uuid,uuid,integer,jsonb),
  public.stop_wallet_deep_check(uuid,uuid,uuid) to service_role;
