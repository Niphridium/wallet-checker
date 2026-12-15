-- One row per check, pinned to the first case version containing its result.
create table wallet_mentions_private.analysis_origins (
  case_id uuid not null,
  kind text not null check (kind in ('deep', 'stopped')),
  run_id text not null,
  version integer not null,
  chain text not null,
  address text not null,
  title text,
  observed_at timestamptz not null,
  level text,
  score jsonb,
  complete boolean,
  primary key (case_id, kind, run_id),
  foreign key (case_id, version) references public.wallet_case_versions(case_id, version) on delete cascade
);
alter table wallet_mentions_private.analysis_origins enable row level security;
revoke all on wallet_mentions_private.analysis_origins from public, anon, authenticated, service_role;
grant select, insert on wallet_mentions_private.analysis_origins to service_role;

create function wallet_mentions_private.index_analysis_origins(v public.wallet_case_versions)
returns void language sql volatile security invoker set search_path = '' as $$
  insert into wallet_mentions_private.analysis_origins
    (case_id, kind, run_id, version, chain, address, title, observed_at, level, score, complete)
  select v.case_id, e.kind, d->>'id', v.version, d->>'chain', d->>'address', v.document->>'title',
    public.wallet_analysis_observed_at(case when e.kind='stopped' then d->>'stoppedAt' else d->>'generatedAt' end, v.created_at),
    case when e.kind='deep' and d->>'verdict' <> 'insufficient' then d->>'level' end,
    case when e.kind='deep' and d->>'verdict' <> 'insufficient' then d->'score' end,
    case when e.kind='deep' then d->'complete' = 'true'::jsonb end
  from (values ('deep', 'deepChecks'), ('stopped', 'stoppedChecks')) e(kind, field)
  cross join lateral wallet_mentions_private.items(v.document->e.field) d
  where d->>'id' is not null and d->>'address' is not null and d->>'chain' in ('tron','bitcoin')
  on conflict (case_id, kind, run_id) do nothing;
$$;

create function wallet_mentions_private.on_analysis_version() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform wallet_mentions_private.index_analysis_origins(new);
  return new;
end;
$$;
revoke all on function wallet_mentions_private.on_analysis_version(),
  wallet_mentions_private.index_analysis_origins(public.wallet_case_versions) from public, anon, authenticated;
grant execute on function wallet_mentions_private.on_analysis_version(),
  wallet_mentions_private.index_analysis_origins(public.wallet_case_versions) to service_role;

create trigger index_analysis_origins after insert on public.wallet_case_versions
for each row execute function wallet_mentions_private.on_analysis_version();

do $$
declare
  v public.wallet_case_versions;
begin
  for v in select * from public.wallet_case_versions order by case_id, version loop
    perform wallet_mentions_private.index_analysis_origins(v);
  end loop;
end;
$$;

create or replace function public.list_wallet_analysis_history(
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
      null::uuid as case_id, null::integer as version, null::text as title, null::text as current_title
    from public.wallet_reports r
    where p_kind = 'wallet' and r.owner_id = p_owner and (p_chain is null or r.chain = p_chain)

    union all

    select a.kind, a.run_id, a.chain, a.address, a.observed_at, a.level, a.score,
      case when a.kind = 'stopped' then 'stopped' end, a.complete, c.id, a.version, coalesce(a.title, c.title), c.title
    from public.wallet_cases c
    join wallet_mentions_private.analysis_origins a on a.case_id = c.id
    where p_kind = 'wallet' and c.owner_id = p_owner and (p_chain is null or a.chain = p_chain)

    union all

    select 'transaction', t.id::text, t.chain, t.tx_id, t.observed_at, null, null,
      t.status, null, null, null, null, null
    from public.wallet_transaction_analyses t
    where p_kind = 'transaction' and t.owner_id = p_owner and (p_chain is null or t.chain = p_chain)
  )
  select e.kind, e.id, e.chain, e.subject, e.observed_at, e.level, e.score, e.status, e.complete, e.case_id, e.version, e.title, count(*) over ()
  from entries e
  where (p_since is null or e.observed_at >= p_since)
    and (p_filter is null or p_filter = coalesce(e.status, e.level, 'insufficient'))
    and (p_query is null or strpos(lower(e.subject), lower(p_query)) > 0 or strpos(lower(e.title), lower(p_query)) > 0
      or strpos(lower(e.current_title), lower(p_query)) > 0)
  order by e.observed_at desc, e.kind desc, e.id desc, e.case_id desc
  limit least(greatest(p_limit, 1), 100) + 1 offset greatest(p_offset, 0);
$$;
