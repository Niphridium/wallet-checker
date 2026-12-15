create table public.wallet_check_batches (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  input_digest text not null,
  row_count integer not null check (row_count between 1 and 50),
  created_at timestamptz not null default now()
);
create index wallet_check_batches_owner_created on public.wallet_check_batches(owner_id, created_at desc);

create table public.wallet_check_batch_rows (
  batch_id uuid not null references public.wallet_check_batches(id) on delete cascade,
  position integer not null check (position between 1 and 50),
  address text not null check (char_length(address) <= 100),
  chain text check (chain in ('tron', 'bitcoin')),
  state text not null check (state in ('pending', 'running', 'complete', 'partial', 'failed', 'invalid', 'duplicate')),
  duplicate_of integer check (duplicate_of between 1 and position - 1),
  error_code text check (error_code in ('columns', 'address', 'chain', 'source')),
  lease_id uuid,
  lease_until timestamptz,
  report_id uuid references public.wallet_reports(id) on delete set null,
  score integer,
  level text check (level in ('low', 'medium', 'high')),
  verdict text,
  checked_at timestamptz,
  primary key (batch_id, position),
  check ((state = 'duplicate') = (duplicate_of is not null)),
  check ((state = 'invalid') or chain is not null),
  check ((state = 'running') = (lease_id is not null and lease_until is not null))
);
create index wallet_check_batch_rows_running on public.wallet_check_batch_rows(batch_id, lease_until) where state = 'running';

alter table public.wallet_check_batches enable row level security;
alter table public.wallet_check_batch_rows enable row level security;
revoke all on public.wallet_check_batches, public.wallet_check_batch_rows from public, anon, authenticated, service_role;
grant select on public.wallet_check_batches, public.wallet_check_batch_rows to authenticated;
grant select, insert on public.wallet_check_batches to service_role;
grant select, insert, update on public.wallet_check_batch_rows to service_role;

create policy wallet_check_batches_owner_read on public.wallet_check_batches
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy wallet_check_batch_rows_owner_read on public.wallet_check_batch_rows
  for select to authenticated using (exists (
    select 1 from public.wallet_check_batches b where b.id = batch_id and b.owner_id = (select auth.uid())
  ));

create function public.create_wallet_check_batch(p_owner uuid, p_batch uuid, p_digest text, p_rows jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  inserted uuid;
begin
  insert into public.wallet_check_batches (id, owner_id, input_digest, row_count)
    values (p_batch, p_owner, p_digest, jsonb_array_length(p_rows))
    on conflict (id) do nothing returning id into inserted;
  if inserted is null then
    if exists (select 1 from public.wallet_check_batches where id=p_batch and owner_id=p_owner and input_digest=p_digest) then
      return 'ok';
    end if;
    return 'conflict';
  end if;
  insert into public.wallet_check_batch_rows (batch_id, position, address, chain, state, duplicate_of, error_code)
    select p_batch, r.position, r.address, r.chain, r.state, r.duplicate_of, r.error_code
    from jsonb_to_recordset(p_rows) as r(position integer, address text, chain text, state text, duplicate_of integer, error_code text);
  return 'ok';
end;
$$;

create function public.claim_wallet_check_batch_row(p_owner uuid, p_batch uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  instant timestamptz := statement_timestamp();
  running_until timestamptz;
  selected public.wallet_check_batch_rows%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 65));
  if not exists (select 1 from public.wallet_check_batches where id=p_batch and owner_id=p_owner) then
    return jsonb_build_object('state', 'not_found');
  end if;
  select min(r.lease_until) into running_until
    from public.wallet_check_batch_rows r join public.wallet_check_batches b on r.batch_id=b.id
    where b.owner_id=p_owner and r.state='running' and r.lease_until > instant;
  if running_until is not null then
    return jsonb_build_object('state', 'waiting', 'retry_at', running_until);
  end if;

  select * into selected from public.wallet_check_batch_rows
    where batch_id=p_batch and state in ('pending', 'running') order by position limit 1 for update;
  if not found then return jsonb_build_object('state', 'done'); end if;
  if (select count(*) from public.wallet_reports where owner_id=p_owner) >= 1000 then
    return jsonb_build_object('state', 'report_limit');
  end if;
  update public.wallet_check_batch_rows set state='running', lease_id=gen_random_uuid(), lease_until=instant + interval '6 minutes'
    where batch_id=p_batch and position=selected.position returning * into selected;
  return jsonb_build_object('state', 'running', 'position', selected.position, 'address', selected.address,
    'chain', selected.chain, 'lease_id', selected.lease_id);
end;
$$;

create function public.finish_wallet_check_batch_row(
  p_owner uuid, p_batch uuid, p_position integer, p_lease uuid, p_report jsonb, p_digest text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  selected public.wallet_check_batch_rows%rowtype;
  saved_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 65));
  select r.* into selected from public.wallet_check_batch_rows r join public.wallet_check_batches b on r.batch_id=b.id
    where r.batch_id=p_batch and b.owner_id=p_owner and r.position=p_position and r.state='running' and r.lease_id=p_lease
      and r.lease_until > statement_timestamp()
    for update of r;
  if not found then return 'stale'; end if;

  if p_report is null then
    update public.wallet_check_batch_rows set state='failed', error_code='source', lease_id=null, lease_until=null
      where batch_id=p_batch and position=p_position;
    return 'ok';
  end if;
  if (select count(*) from public.wallet_reports where owner_id=p_owner) >= 1000 then
    update public.wallet_check_batch_rows set state='pending', lease_id=null, lease_until=null where batch_id=p_batch and position=p_position;
    return 'report_limit';
  end if;
  if selected.address is distinct from p_report->>'address' or selected.chain is distinct from p_report->>'chain'
      or jsonb_typeof(p_report->'complete') is distinct from 'boolean' or p_digest is null then
    raise exception 'Invalid batch result';
  end if;

  insert into public.wallet_reports (owner_id, chain, address, report, digest, generated_at)
    values (p_owner, selected.chain, selected.address, p_report, p_digest, (p_report->>'generatedAt')::timestamptz)
    returning id into saved_id;
  update public.wallet_check_batch_rows set
    state=case when (p_report->>'complete')::boolean then 'complete' else 'partial' end,
    score=case when p_report->>'verdict' <> 'insufficient' then (p_report->>'score')::integer end,
    level=case when p_report->>'verdict' <> 'insufficient' then p_report->>'level' end,
    verdict=p_report->>'verdict', checked_at=(p_report->>'generatedAt')::timestamptz,
    report_id=saved_id, lease_id=null, lease_until=null
  where batch_id=p_batch and position=p_position;
  return 'ok';
end;
$$;

revoke all on function public.create_wallet_check_batch(uuid, uuid, text, jsonb),
  public.claim_wallet_check_batch_row(uuid, uuid), public.finish_wallet_check_batch_row(uuid, uuid, integer, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.create_wallet_check_batch(uuid, uuid, text, jsonb),
  public.claim_wallet_check_batch_row(uuid, uuid), public.finish_wallet_check_batch_row(uuid, uuid, integer, uuid, jsonb, text)
  to service_role;
