create table public.wallet_deep_check_jobs (
  id uuid primary key,
  case_id uuid not null references public.wallet_cases(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  chain text not null check (chain in ('tron', 'bitcoin')),
  address text not null,
  state text not null default 'queued' check (state in ('queued', 'collect', 'analyze', 'save', 'saved', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 2),
  lease_id uuid,
  lease_until timestamptz,
  version integer check (version > 0),
  partial boolean,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index wallet_deep_check_jobs_case_recent on public.wallet_deep_check_jobs(case_id, created_at desc);
create index wallet_deep_check_jobs_due on public.wallet_deep_check_jobs(lease_until, created_at)
  where state in ('queued', 'collect', 'analyze', 'save');
create index wallet_deep_check_jobs_owner_active on public.wallet_deep_check_jobs(owner_id)
  where state in ('queued', 'collect', 'analyze', 'save');
create unique index wallet_deep_check_jobs_active_address on public.wallet_deep_check_jobs(case_id, address)
  where state in ('queued', 'collect', 'analyze', 'save');

alter table public.wallet_deep_check_jobs enable row level security;
revoke all on public.wallet_deep_check_jobs from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_deep_check_jobs to service_role;

create function public.enqueue_wallet_deep_checks(p_owner uuid, p_case uuid, p_runs jsonb)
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

  for chosen in select * from jsonb_to_recordset(p_runs) as input(id uuid, address text) loop
    select * into current_job from public.wallet_deep_check_jobs where id = chosen.id;
    if found then
      if current_job.case_id <> p_case or current_job.address <> chosen.address then return '{"error":"invalid_address"}'; end if;
      ids := array_append(ids, current_job.id);
      continue;
    end if;
    select item->>'chain' into current_chain from jsonb_array_elements(current_document->'addresses') item where item->>'address' = chosen.address;
    if current_chain is null then return '{"error":"invalid_address"}'; end if;
    select * into current_job from public.wallet_deep_check_jobs
      where case_id = p_case and address = chosen.address and state in ('queued', 'collect', 'analyze', 'save');
    if found then return '{"error":"deep_check_active"}'; end if;
    ids := array_append(ids, chosen.id);
    additions := additions || jsonb_build_array(jsonb_build_object('id', chosen.id, 'address', chosen.address, 'chain', current_chain));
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
    insert into public.wallet_deep_check_jobs(id, case_id, owner_id, address, chain)
      select input.id, p_case, p_owner, input.address, input.chain
      from jsonb_to_recordset(additions) as input(id uuid, address text, chain text);
  end if;
  return jsonb_build_object('ids', ids);
end;
$$;

create function public.claim_wallet_deep_check(p_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  job public.wallet_deep_check_jobs%rowtype;
begin
  select * into job from public.wallet_deep_check_jobs where id = p_id
    and state in ('queued', 'collect', 'analyze', 'save') and (lease_until is null or lease_until <= statement_timestamp())
    for update skip locked;
  if not found then return null; end if;
  if job.attempts >= 2 then
    update public.wallet_deep_check_jobs set state = 'failed', error_code = 'timeout',
      lease_id = null, lease_until = null, updated_at = now() where id = p_id;
    return null;
  end if;
  update public.wallet_deep_check_jobs set state = 'collect', attempts = job.attempts + 1,
    lease_id = gen_random_uuid(), lease_until = now() + interval '6 minutes', updated_at = now()
    where id = p_id returning * into job;
  return to_jsonb(job);
end;
$$;

create function public.finish_wallet_deep_check(p_id uuid, p_lease uuid, p_report jsonb, p_error text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  job public.wallet_deep_check_jobs%rowtype;
  base integer;
  saved integer;
  current_document jsonb;
  checks jsonb;
  old_report jsonb;
  outcome text := p_error;
  is_partial boolean;
begin
  select * into job from public.wallet_deep_check_jobs where id = p_id and lease_id = p_lease
    and lease_until > statement_timestamp() for update;
  if not found then return false; end if;
  if outcome is null then
    if p_report->>'id' is distinct from job.id::text or p_report->>'address' is distinct from job.address
        or p_report->>'chain' is distinct from job.chain or jsonb_typeof(p_report->'complete') is distinct from 'boolean' then
      raise exception 'Invalid deep check result';
    end if;
    select current_version into base from public.wallet_cases where id = job.case_id and owner_id = job.owner_id for update;
    if not found then return false; end if;
    select document into current_document from public.wallet_case_versions where case_id = job.case_id and version = base;
    checks := coalesce(current_document->'deepChecks', '[]');
    select item into old_report from jsonb_array_elements(checks) item where item->>'id' = job.id::text;
    if found then
      saved := base;
      is_partial := not (old_report->>'complete')::boolean;
    elsif not exists (select 1 from jsonb_array_elements(current_document->'addresses') item
                    where item->>'address' = job.address and item->>'chain' = job.chain) then
      outcome := 'invalid_address';
    elsif jsonb_array_length(checks) >= 20 then
      outcome := 'deep_check_limit';
    else
      current_document := jsonb_set(current_document, '{deepChecks}', checks || jsonb_build_array(p_report));
      if octet_length(current_document::text) > 3 * 1024 * 1024 then
        outcome := 'case_size';
      else
        saved := public.commit_wallet_case(job.owner_id, job.case_id, base, current_document);
        if saved <= 0 then raise exception 'Deep check case changed while locked'; end if;
        is_partial := not (p_report->>'complete')::boolean;
      end if;
    end if;
  end if;
  update public.wallet_deep_check_jobs set state = case when outcome is null then 'saved' else 'failed' end,
    error_code = outcome, version = saved, partial = is_partial, lease_id = null, lease_until = null, updated_at = now()
    where id = p_id;
  return true;
end;
$$;

revoke all on function public.enqueue_wallet_deep_checks(uuid, uuid, jsonb), public.claim_wallet_deep_check(uuid),
  public.finish_wallet_deep_check(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.enqueue_wallet_deep_checks(uuid, uuid, jsonb), public.claim_wallet_deep_check(uuid),
  public.finish_wallet_deep_check(uuid, uuid, jsonb, text) to service_role;
