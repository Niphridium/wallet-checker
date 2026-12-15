alter table public.wallet_report_api_keys drop constraint wallet_report_api_keys_scope_check,
  add constraint wallet_report_api_keys_scope_check
    check (scope in ('reports:read', 'transactions:read', 'transactions:check'));

create or replace function public.create_wallet_report_api_key(
  p_owner uuid, p_key uuid, p_label text, p_hash text, p_days integer, p_scope text
)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if p_days is null or p_days not in (30, 90)
    or p_scope is null or p_scope not in ('reports:read', 'transactions:read', 'transactions:check') then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 7642));
  if (select count(*) from public.wallet_report_api_keys k
    where k.owner_id = p_owner and k.revoked_at is null and k.expires_at > now()) >= 10 then
    return 'limit';
  end if;
  insert into public.wallet_report_api_keys (id, owner_id, label, token_hash, expires_at, scope)
  values (p_key, p_owner, p_label, p_hash, now() + make_interval(days => p_days), p_scope);
  return 'created';
end;
$$;

create table public.wallet_transaction_api_checks (
  owner_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  snapshot_id uuid not null default gen_random_uuid(),
  input jsonb not null check (jsonb_typeof(input) = 'object'),
  state text not null check (state in ('running', 'retry', 'saved', 'not_found')),
  lease_id uuid,
  available_at timestamptz not null,
  attempted_at timestamptz not null,
  primary key (owner_id, request_id),
  check ((state = 'running') = (lease_id is not null))
);
create index wallet_transaction_api_checks_attempts on public.wallet_transaction_api_checks (owner_id, attempted_at desc);

alter table public.wallet_transaction_api_checks enable row level security;
revoke all on public.wallet_transaction_api_checks from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.wallet_transaction_api_checks to service_role;

create function public.claim_wallet_transaction_api_check(p_hash text, p_request uuid, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  api_key public.wallet_report_api_keys%rowtype;
  job public.wallet_transaction_api_checks%rowtype;
  instant timestamptz := statement_timestamp();
  retry_seconds integer;
begin
  select * into api_key from public.wallet_report_api_keys k
    where k.token_hash = p_hash and k.revoked_at is null and k.expires_at > instant for share;
  if not found then return jsonb_build_object('status', 'unauthorized'); end if;
  if api_key.scope <> 'transactions:check' then return jsonb_build_object('status', 'forbidden'); end if;
  perform pg_advisory_xact_lock(hashtextextended(api_key.owner_id::text, 7562));

  delete from public.wallet_transaction_api_checks j where j.owner_id = api_key.owner_id
    and j.state <> 'saved' and j.attempted_at < instant - interval '7 days';

  select * into job from public.wallet_transaction_api_checks j
    where j.owner_id = api_key.owner_id and j.request_id = p_request for update;
  if found then
    if job.input is distinct from p_input then return jsonb_build_object('status', 'idempotency_conflict'); end if;
    if job.state = 'saved' then
      return coalesce((
        select jsonb_build_object('status', 'saved', 'snapshot',
          jsonb_build_object('id', t.id, 'observedAt', t.observed_at, 'result', t.result))
        from public.wallet_transaction_analyses t where t.owner_id = api_key.owner_id and t.id = job.snapshot_id
      ), jsonb_build_object('status', 'storage_missing'));
    end if;
    if job.state = 'not_found' then return jsonb_build_object('status', 'not_found'); end if;
    if job.available_at > instant then
      retry_seconds := greatest(1, ceil(extract(epoch from job.available_at - instant)));
      return jsonb_build_object('status', job.state, 'retryAfter', retry_seconds);
    end if;
  end if;

  if (select count(*) from public.wallet_transaction_api_checks j where j.owner_id = api_key.owner_id
    and j.attempted_at > instant - interval '1 minute' and j.request_id <> p_request) >= 10 then
    return jsonb_build_object('status', 'rate_limit', 'retryAfter', 60);
  end if;
  if (select count(*) from public.wallet_transaction_analyses t where t.owner_id = api_key.owner_id) >= 1000 then
    return jsonb_build_object('status', 'storage_limit');
  end if;
  insert into public.wallet_transaction_api_checks as j
    (owner_id, request_id, input, state, lease_id, available_at, attempted_at)
  values (api_key.owner_id, p_request, p_input, 'running', gen_random_uuid(), instant + interval '45 seconds', instant)
  on conflict (owner_id, request_id) do update
    set state = excluded.state, lease_id = excluded.lease_id, available_at = excluded.available_at, attempted_at = excluded.attempted_at
  returning j.* into job;
  return jsonb_build_object('status', 'claimed', 'lease', job.lease_id);
end;
$$;

create function public.finish_wallet_transaction_api_check(
  p_hash text, p_request uuid, p_lease uuid, p_outcome text, p_result jsonb
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  api_key public.wallet_report_api_keys%rowtype;
  job public.wallet_transaction_api_checks%rowtype;
  instant timestamptz := statement_timestamp();
begin
  select * into api_key from public.wallet_report_api_keys k
    where k.token_hash = p_hash and k.revoked_at is null and k.expires_at > instant for share;
  if not found then return jsonb_build_object('status', 'unauthorized'); end if;
  if api_key.scope <> 'transactions:check' then return jsonb_build_object('status', 'forbidden'); end if;

  select * into job from public.wallet_transaction_api_checks j where j.owner_id = api_key.owner_id
    and j.request_id = p_request and j.lease_id = p_lease and j.available_at > instant for update;
  if not found then return jsonb_build_object('status', 'retry', 'retryAfter', 5); end if;

  if p_outcome = 'retry' then
    update public.wallet_transaction_api_checks set state = 'retry', lease_id = null, available_at = instant + interval '10 seconds'
      where owner_id = job.owner_id and request_id = p_request;
    return jsonb_build_object('status', 'retry', 'retryAfter', 10);
  end if;
  if p_outcome = 'not_found' then
    update public.wallet_transaction_api_checks set state = 'not_found', lease_id = null
      where owner_id = job.owner_id and request_id = p_request;
    return jsonb_build_object('status', 'not_found');
  end if;
  if p_outcome is distinct from 'saved' or p_result is null
    or (p_result#>>'{transaction,chain}') is distinct from (job.input->>'chain')
    or (p_result#>>'{transaction,txId}') is distinct from (job.input->>'txId') then
    return jsonb_build_object('status', 'invalid_result');
  end if;
  if not public.save_wallet_transaction_analysis(job.owner_id, job.snapshot_id, instant, p_result) then
    update public.wallet_transaction_api_checks set state = 'retry', lease_id = null, available_at = instant + interval '10 seconds'
      where owner_id = job.owner_id and request_id = p_request;
    return jsonb_build_object('status', 'storage_limit');
  end if;
  update public.wallet_transaction_api_checks set state = 'saved', lease_id = null
    where owner_id = job.owner_id and request_id = p_request;
  return jsonb_build_object('status', 'saved', 'snapshot',
    jsonb_build_object('id', job.snapshot_id, 'observedAt', instant, 'result', p_result));
end;
$$;

revoke all on function public.claim_wallet_transaction_api_check(text, uuid, jsonb),
  public.finish_wallet_transaction_api_check(text, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.claim_wallet_transaction_api_check(text, uuid, jsonb),
  public.finish_wallet_transaction_api_check(text, uuid, uuid, text, jsonb) to service_role;
