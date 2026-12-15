create table public.wallet_transaction_analyses (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  chain text not null check (chain in ('tron', 'bitcoin')),
  tx_id text not null check (tx_id ~ '^[a-f0-9]{64}$'),
  status text not null check (status in ('confirmed', 'pending', 'failed', 'unknown')),
  observed_at timestamptz not null,
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  primary key (owner_id, id)
);

create index wallet_transaction_analyses_owner_time on public.wallet_transaction_analyses (owner_id, observed_at desc, id desc);
alter table public.wallet_transaction_analyses enable row level security;
revoke all on public.wallet_transaction_analyses from public, anon, authenticated, service_role;
grant select, insert on public.wallet_transaction_analyses to service_role;

create function public.save_wallet_transaction_analysis(
  p_owner uuid, p_id uuid, p_observed_at timestamptz, p_result jsonb
) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 73));
  if exists (select 1 from public.wallet_transaction_analyses a where a.owner_id = p_owner and a.id = p_id) then
    return true;
  end if;
  if (select count(*) from public.wallet_transaction_analyses a where a.owner_id = p_owner) >= 1000 then
    return false;
  end if;
  insert into public.wallet_transaction_analyses(owner_id, id, chain, tx_id, status, observed_at, result)
  values (p_owner, p_id, p_result->'transaction'->>'chain', p_result->'transaction'->>'txId',
    p_result->'transaction'->>'status', p_observed_at, p_result);
  return true;
end;
$$;

create function public.wallet_analysis_observed_at(p_time text, p_default timestamptz) returns timestamptz
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$' then
    return p_time::timestamptz;
  end if;
  return p_default;
exception when invalid_datetime_format or datetime_field_overflow then
  return p_default;
end;
$$;

create function public.list_wallet_analysis_history(
  p_owner uuid, p_kind text, p_chain text, p_query text, p_since timestamptz,
  p_filter text, p_offset integer, p_limit integer
) returns table (
  kind text, id text, chain text, subject text, observed_at timestamptz,
  level text, score jsonb, status text, complete boolean, case_id uuid, version integer, title text, total bigint
)
language sql stable security invoker set search_path = '' as $$
  with entries as (
    select 'wallet'::text as kind, r.id::text as id, r.chain, r.address as subject, r.generated_at as observed_at,
      case when r.report->>'verdict' <> 'insufficient' then r.report->>'level' end as level,
      case when r.report->>'verdict' <> 'insufficient' then r.report->'score' end as score,
      null::text as status, r.report->'complete' = 'true'::jsonb as complete,
      null::uuid as case_id, null::integer as version, null::text as title
    from public.wallet_reports r
    where p_kind = 'wallet' and r.owner_id = p_owner and (p_chain is null or r.chain = p_chain)

    union all

    select 'deep', d->>'id', d->>'chain', d->>'address',
      public.wallet_analysis_observed_at(d->>'generatedAt', v.created_at),
      case when d->>'verdict' <> 'insufficient' then d->>'level' end,
      case when d->>'verdict' <> 'insufficient' then d->'score' end,
      null, d->'complete' = 'true'::jsonb, c.id, v.version, c.title
    from public.wallet_cases c
    join public.wallet_case_versions v on v.case_id = c.id and v.version = c.current_version
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v.document->'deepChecks') = 'array'
      then v.document->'deepChecks' else '[]'::jsonb end) d
    where p_kind = 'wallet' and c.owner_id = p_owner
      and d->>'id' is not null and d->>'address' is not null and d->>'chain' in ('tron', 'bitcoin')
      and (p_chain is null or d->>'chain' = p_chain)

    union all

    select 'transaction', t.id::text, t.chain, t.tx_id, t.observed_at, null, null,
      t.status, null, null, null, null
    from public.wallet_transaction_analyses t
    where p_kind = 'transaction' and t.owner_id = p_owner and (p_chain is null or t.chain = p_chain)
  )
  select e.kind, e.id, e.chain, e.subject, e.observed_at, e.level, e.score, e.status, e.complete, e.case_id, e.version, e.title, count(*) over ()
  from entries e
  where (p_since is null or e.observed_at >= p_since)
    and (p_filter is null or p_filter = coalesce(e.status, e.level, 'insufficient'))
    and (p_query is null or strpos(lower(e.subject), lower(p_query)) > 0 or strpos(lower(e.title), lower(p_query)) > 0)
  order by e.observed_at desc, e.kind desc, e.id desc, e.case_id desc
  limit least(greatest(p_limit, 1), 100) + 1 offset greatest(p_offset, 0);
$$;

revoke all on function public.save_wallet_transaction_analysis(uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.save_wallet_transaction_analysis(uuid, uuid, timestamptz, jsonb) to service_role;
revoke all on function public.list_wallet_analysis_history(uuid, text, text, text, timestamptz, text, integer, integer) from public, anon, authenticated;
grant execute on function public.list_wallet_analysis_history(uuid, text, text, text, timestamptz, text, integer, integer) to service_role;
revoke all on function public.wallet_analysis_observed_at(text, timestamptz) from public, anon, authenticated;
grant execute on function public.wallet_analysis_observed_at(text, timestamptz) to service_role;
