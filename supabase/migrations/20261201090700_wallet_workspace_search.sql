create index wallet_address_mentions_transaction on public.wallet_address_mentions (owner_id, tx_id, chain)
where tx_id <> '';

create index wallet_transaction_analyses_lookup on public.wallet_transaction_analyses (owner_id, tx_id);

create function public.search_wallet_workspace(
  p_owner uuid, p_kind text, p_query text, p_chain text, p_offset integer
) returns table (
  kind text, id uuid, version integer, chain text, title text, subject text, observed_at timestamptz, deep_check_id text
)
language sql stable security invoker set search_path = '' as $$
  with mentions as (
    select m.source_type, m.source_id, m.version, m.chain, max(m.seen_at) as seen_at
    from public.wallet_address_mentions m
    where m.owner_id = p_owner and (
      (p_kind = 'address' and m.chain = p_chain and m.address = p_query)
      or (p_kind = 'transaction' and m.tx_id <> '' and m.tx_id = p_query)
    )
    group by m.source_type, m.source_id, m.version, m.chain
  ), case_hits as (
    select m.source_id as id, m.version, m.chain, m.seen_at, null::text as deep_check_id
    from mentions m where m.source_type = 'case'

    union all

    -- Include saved deep-check evidence even when BTC outputs were not attributed to a counterparty.
    select c.id, v.version, d->>'chain', v.created_at, d->>'id'
    from public.wallet_cases c
    join public.wallet_case_versions v on v.case_id = c.id and v.version = c.current_version
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v.document->'deepChecks') = 'array'
      then v.document->'deepChecks' else '[]'::jsonb end) d
    where p_kind = 'transaction' and c.owner_id = p_owner and d->>'chain' in ('tron','bitcoin')
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(d->'evidence') = 'array'
          then d->'evidence' else '[]'::jsonb end) e where lower(e->>'txId') = p_query
      )
  ), case_matches as (
    select distinct on (h.id, h.version, h.chain) h.id, h.version, h.chain, h.seen_at, h.deep_check_id
    from case_hits h order by h.id, h.version, h.chain, h.deep_check_id nulls last, h.seen_at desc
  ), results as (
    select 'case'::text as kind, c.id, c.current_version as version, null::text as chain,
      c.title, null::text as subject, c.updated_at as observed_at, null::text as deep_check_id,
      case when lower(c.title) = lower(p_query) or c.id::text = lower(p_query) then 0 else 1 end as priority
    from public.wallet_cases c
    where p_kind = 'case' and p_query <> '' and c.owner_id = p_owner
      and (strpos(lower(c.title), lower(p_query)) > 0 or c.id::text = lower(p_query))

    union all

    select 'case', c.id, h.version, h.chain, v.document->>'title', p_query, h.seen_at, h.deep_check_id, 1
    from case_matches h
    join public.wallet_cases c on c.id = h.id and c.owner_id = p_owner
    join public.wallet_case_versions v on v.case_id = c.id and v.version = h.version and v.version <= c.current_version

    union all

    select 'report', r.id, 0, r.chain, null, r.address, r.generated_at, null,
      case when p_kind = 'address' and r.address = p_query then 0 else 1 end
    from public.wallet_reports r
    where r.owner_id = p_owner and (
      (p_kind = 'address' and r.chain = p_chain and (r.address = p_query or exists (
        select 1 from mentions m where m.source_type = 'report' and m.source_id = r.id and m.chain = r.chain
      ))) or
      (p_kind = 'transaction' and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(r.report->'evidence') = 'array'
          then r.report->'evidence' else '[]'::jsonb end) e where lower(e->>'txId') = p_query
      ))
    )

    union all

    select 'transaction', t.id, 0, t.chain, null, t.tx_id, t.observed_at, null, 0
    from public.wallet_transaction_analyses t
    where t.owner_id = p_owner and (
      (p_kind = 'transaction' and t.tx_id = p_query) or
      (p_kind = 'address' and t.chain = p_chain and case t.chain
        when 'tron' then jsonb_path_exists(t.result, '$.transaction.transfers[*] ? (@.from == $address || @.to == $address)', jsonb_build_object('address', p_query), true)
        else jsonb_path_exists(t.result, '$.transaction.inputs[*] ? (@.address == $address)', jsonb_build_object('address', p_query), true)
          or jsonb_path_exists(t.result, '$.transaction.outputs[*] ? (@.address == $address)', jsonb_build_object('address', p_query), true)
      end)
    )

    union all

    select 'alert', a.id, 0, h.chain, w.label, w.address, a.created_at, null, 1
    from mentions h
    join public.wallet_monitor_events a on h.source_type = 'alert' and a.id = h.source_id and a.owner_id = p_owner
    join public.wallet_monitors w on w.id = a.monitor_id and w.owner_id = p_owner and w.chain = h.chain

    union all

    select 'monitor', w.id, 0, w.chain, w.label, w.address, w.created_at, null, 1
    from public.wallet_monitors w
    where p_kind = 'address' and w.owner_id = p_owner and w.chain = p_chain and w.address = p_query
      and w.next_check_at <> 'infinity'::timestamptz

    union all

    select 'personal_list', a.id, 0, a.chain, a.label, a.address, a.updated_at, null, 1
    from public.wallet_personal_addresses a
    where p_kind = 'address' and a.owner_id = p_owner and a.chain = p_chain and a.address = p_query and a.active
  )
  select r.kind, r.id, r.version, r.chain, r.title, r.subject, r.observed_at, r.deep_check_id
  from results r
  order by r.priority, r.observed_at desc, r.kind, r.id, r.version desc, r.chain
  limit 21 offset greatest(p_offset, 0);
$$;

revoke all on function public.search_wallet_workspace(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.search_wallet_workspace(uuid, text, text, text, integer) to service_role;
