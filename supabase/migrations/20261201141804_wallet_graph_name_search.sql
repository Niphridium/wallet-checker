create function wallet_mentions_private.graph_names(p_document jsonb)
returns table(kind text, node_id text, name text)
language sql immutable set search_path = '' as $$
  select 'label', view.key, view.value->>'label'
  from jsonb_each(case when jsonb_typeof(p_document->'nodeViews')='object'
    then p_document->'nodeViews' else '{}'::jsonb end) view
  union all
  select case when n->>'type'='entity' then 'entity' else 'label' end, n->>'id',
    coalesce(n->>'fullLabel',n->>'label')
  from wallet_mentions_private.items(p_document->'snapshots') s
  cross join lateral wallet_mentions_private.items(s->'graph'->'nodes') n
  where n->>'type'='entity' or n->>'label' <> left(n->>'address',5)||'…'||right(n->>'address',5)
  union all
  select entry.kind, entry.node_id, entry.name
  from wallet_mentions_private.items(p_document->'deepChecks') r
  cross join lateral (
    select 'entity' as kind, 'e:'||(r->'entity'->>'id') as node_id, r->'entity'->>'name' as name
    union all
    select 'entity', 'e:'||(related.value->'entity'->>'id'), related.value->'entity'->>'name'
    from wallet_mentions_private.items(r->'entity'->'links') with ordinality related(value, position)
    where related.position <= 8
    union all
    (select 'label', 'a:'||(r->>'address'), f->'params'->>'name'
     from wallet_mentions_private.items(r->'flags') f where f->>'code'='SERVICE_MATCH' limit 1)
    union all
    select 'label', 'a:'||(p->>'address'), label #>> '{}'
    from (
      select party.value as p
      from wallet_mentions_private.items(r->'counterparties') with ordinality party(value, position)
      where party.value->>'address' <> r->>'address' and (r->>'chain'='bitcoin' or (
        party.value->>'address' <> 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' and (
          party.value->'inUsdt' > '0'::jsonb or party.value->'outUsdt' > '0'::jsonb)))
      order by party.position
      limit case when r->>'chain'='bitcoin' then 8 end
    ) visible_parties
    cross join lateral wallet_mentions_private.items(p->'serviceLabels') label
  ) entry
  where exists (select 1 from wallet_mentions_private.items(p_document->'addresses') a where a->>'address'=r->>'address');
$$;

create function public.search_wallet_graph_names(p_owner uuid, p_kind text, p_query text, p_offset integer)
returns table (
  id uuid, title text, current_version integer, updated_at timestamptz,
  matched_version integer, match_kind text, match_node text, match_name text, document jsonb
)
language sql stable security invoker set search_path = '' as $$
  with owned as materialized (
    select c.id,c.title,c.current_version
    from public.wallet_cases c where c.owner_id=p_owner
  ), hits as (
    select distinct on (c.id) c.id, v.version, v.created_at, hit.kind, hit.node_id, hit.name
    from owned c
    join public.wallet_case_versions v on v.case_id=c.id and v.version<=c.current_version
    cross join lateral (
      select n.kind, n.node_id, n.name
      from wallet_mentions_private.graph_names(v.document) n
      where n.node_id is not null and p_kind in ('auto',n.kind)
      union all
      select 'title', null, coalesce(v.document->>'title',c.title) where p_kind='auto'
    ) hit
    where char_length(p_query) between 1 and 100 and strpos(lower(hit.name),lower(p_query)) > 0
    order by c.id, v.version desc, (hit.kind='title') desc, hit.name collate "C", hit.node_id collate "C"
  ), page as materialized (
    select * from hits order by created_at desc, id limit 21 offset greatest(p_offset,0)
  )
  select c.id, coalesce(v.document->>'title',c.title), c.current_version, p.created_at,
    p.version, p.kind, p.node_id, p.name, v.document
  from page p join owned c on c.id=p.id
  join public.wallet_case_versions v on v.case_id=p.id and v.version=p.version
  order by p.created_at desc, p.id;
$$;

revoke all on function wallet_mentions_private.graph_names(jsonb) from public, anon, authenticated;
revoke all on function public.search_wallet_graph_names(uuid,text,text,integer) from public, anon, authenticated;
grant execute on function wallet_mentions_private.items(jsonb), wallet_mentions_private.graph_names(jsonb),
  public.search_wallet_graph_names(uuid,text,text,integer) to service_role;
