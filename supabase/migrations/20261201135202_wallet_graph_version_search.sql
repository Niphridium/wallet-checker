create function public.search_wallet_graph_versions(
  p_owner uuid, p_kind text, p_query text, p_chain text, p_offset integer
) returns table (
  id uuid, title text, current_version integer, updated_at timestamptz,
  matched_version integer, matched_chains text[], document jsonb
)
language sql stable security invoker set search_path = '' as $$
  with hits as (
    select m.source_id, m.version, m.chain from public.wallet_address_mentions m
    where p_kind = 'address' and m.owner_id = p_owner and m.source_type = 'case'
      and m.chain = p_chain and m.address = p_query
    union all
    select m.source_id, m.version, m.chain from public.wallet_address_mentions m
    where p_kind = 'transaction' and m.owner_id = p_owner and m.source_type = 'case'
      and m.tx_id <> '' and m.tx_id = p_query
  ), versions as (
    select c.id, v.version, v.created_at, array_agg(distinct hits.chain order by hits.chain) as chains
    from hits
    join public.wallet_cases c on c.id = hits.source_id and c.owner_id = p_owner
    join public.wallet_case_versions v on v.case_id = c.id and v.version = hits.version and v.version <= c.current_version
    group by c.id, v.version, v.created_at
  ), latest as (
    select distinct on (v.id) v.id, v.version, v.created_at, v.chains
    from versions v
    order by v.id, v.version desc
  ), page as materialized (
    select l.id, l.version, l.created_at, l.chains
    from latest l
    order by l.created_at desc, l.id
    limit 21 offset greatest(p_offset, 0)
  )
  select c.id, coalesce(v.document->>'title', c.title), c.current_version, p.created_at,
    p.version, p.chains, v.document
  from page p
  join public.wallet_cases c on c.id = p.id and c.owner_id = p_owner
  join public.wallet_case_versions v on v.case_id = p.id and v.version = p.version
  order by p.created_at desc, p.id;
$$;

revoke all on function public.search_wallet_graph_versions(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.search_wallet_graph_versions(uuid, text, text, text, integer) to service_role;
