-- A NULL period preserves the original latest-history request and its checkpoints.
alter table public.wallet_deep_check_jobs add column history_period jsonb
  check (history_period is null or (
    jsonb_typeof(history_period) = 'object' and history_period ?& array['from','to']
    and jsonb_typeof(history_period->'from') = 'string' and jsonb_typeof(history_period->'to') = 'string'
    and history_period->>'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and history_period->>'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and (history_period->>'from')::date <= (history_period->>'to')::date
  ));

create or replace function public.enqueue_wallet_deep_checks(p_owner uuid, p_case uuid, p_runs jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  base integer;
  current_document jsonb;
  chosen record;
  current_job public.wallet_deep_check_jobs%rowtype;
  current_chain text;
  ids uuid[] := '{}';
  additions jsonb := '[]';
  active_count integer;
begin
  if jsonb_typeof(p_runs) is distinct from 'array' then return '{"error":"invalid_address"}'; end if;
  if jsonb_array_length(p_runs) not between 1 and 2 then return '{"error":"invalid_address"}'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 66));
  select current_version into base from public.wallet_cases where id = p_case and owner_id = p_owner for update;
  if not found then return '{"error":"not_found"}'; end if;
  select document into current_document from public.wallet_case_versions where case_id = p_case and version = base;
  if current_document ? 'travelRuleDemo' then return '{"error":"invalid_address"}'; end if;

  for chosen in select * from jsonb_to_recordset(p_runs) as input(id uuid, address text, period jsonb) loop
    select * into current_job from public.wallet_deep_check_jobs where id = chosen.id;
    if found then
      if current_job.case_id <> p_case or current_job.address <> chosen.address then return '{"error":"invalid_address"}'; end if;
      if current_job.history_period is distinct from chosen.period then return '{"error":"invalid_period"}'; end if;
      ids := array_append(ids, current_job.id);
      continue;
    end if;
    select item->>'chain' into current_chain from jsonb_array_elements(current_document->'addresses') item where item->>'address' = chosen.address;
    if current_chain is null then return '{"error":"invalid_address"}'; end if;
    select * into current_job from public.wallet_deep_check_jobs
      where case_id = p_case and address = chosen.address and state in ('queued', 'collect', 'analyze', 'save');
    if found then return '{"error":"deep_check_active"}'; end if;
    ids := array_append(ids, chosen.id);
    additions := additions || jsonb_build_array(jsonb_build_object('id', chosen.id, 'address', chosen.address, 'chain', current_chain, 'period', chosen.period));
  end loop;

  if jsonb_array_length(additions) > 0 then
    select count(*) into active_count from public.wallet_deep_check_jobs
      where case_id = p_case and state in ('queued', 'collect', 'analyze', 'save');
    if coalesce(jsonb_array_length(current_document->'deepChecks'), 0) + active_count + jsonb_array_length(additions) > 20 then
      return '{"error":"deep_check_limit"}';
    end if;
    select count(*) into active_count from public.wallet_deep_check_jobs
      where owner_id = p_owner and state in ('queued', 'collect', 'analyze', 'save');
    if active_count + jsonb_array_length(additions) > 4 then return '{"error":"jobs_limit"}'; end if;
    insert into public.wallet_deep_check_jobs(id, case_id, owner_id, address, chain, history_period, history_cutoff)
      select input.id, p_case, p_owner, input.address, input.chain, input.period,
        least(now(), (((input.period->>'to')::date + 1)::timestamp at time zone 'UTC') - interval '1 millisecond')
      from jsonb_to_recordset(additions) as input(id uuid, address text, chain text, period jsonb);
  end if;
  return jsonb_build_object('ids', ids);
end;
$$;

create or replace function public.resume_wallet_deep_check(p_owner uuid, p_case uuid, p_source uuid)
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
  result := public.enqueue_wallet_deep_checks(p_owner,p_case,jsonb_build_array(jsonb_build_object('id',child,'address',source.address,'period',source.history_period)));
  if result ? 'error' then return result; end if;
  update public.wallet_deep_check_jobs set resume_of=p_source, checkpoint_step=source.checkpoint_step,
    checkpoint_rows=source.checkpoint_rows, history_cutoff=source.history_cutoff, history_cursor=source.history_cursor
    where id=child;
  return jsonb_build_object('id',child);
end;
$$;

create or replace function public.stop_wallet_deep_check(p_owner uuid, p_case uuid, p_id uuid)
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
  doc := jsonb_set(doc, '{stoppedChecks}', coalesce(doc->'stoppedChecks','[]') || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'id',p_id,'chain',job.chain,'address',job.address,'count',jsonb_array_length(job.checkpoint_rows),'stoppedAt',stamp,'historyPeriod',job.history_period
  ))));
  if public.commit_wallet_case(p_owner,p_case,base,doc) <> base+1 then raise exception 'Case changed'; end if;
  update public.wallet_deep_check_jobs set state='stopped', partial=true, version=base+1,
    updated_at=stamp, lease_id=null, lease_until=null where id=p_id;
  return 'stopped';
end;
$$;
