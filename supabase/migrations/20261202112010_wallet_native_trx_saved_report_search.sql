-- Native TRX is stored separately from risk evidence. Match direction and hash on the same transfer.
create or replace function public.search_wallet_risk_reports(
  p_owner uuid, p_chain text, p_address text, p_tx_id text, p_direction text, p_offset integer
) returns table (id uuid, chain text, address text, generated_at timestamptz, level text, score jsonb, complete boolean)
language sql stable security invoker set search_path = '' as $$
  select r.id, r.chain, r.address, r.generated_at, r.report->>'level',
    case when r.report->>'verdict' <> 'insufficient' then r.report->'score' end,
    r.report->'complete' = 'true'::jsonb
  from public.wallet_reports r
  where r.owner_id = p_owner
    and r.chain = p_chain
    and p_direction in ('all', 'incoming', 'outgoing')
    and ((p_address is not null and p_tx_id is null and r.address = p_address)
         or (p_address is null and p_tx_id ~ '^[a-f0-9]{64}$'))
    and ((p_tx_id is null and p_direction = 'all') or exists (
      select 1
      from (values (r.report->'evidence'),
                   (case when r.chain = 'tron' then r.report #> '{nativeTrxHistory,transfers}' end)
           ) as source(rows)
      cross join lateral jsonb_array_elements(case when jsonb_typeof(source.rows) = 'array'
        then source.rows else '[]'::jsonb end) as evidence
      where (p_tx_id is null or lower(evidence->>'txId') = p_tx_id)
        and (p_direction = 'all' or evidence->>'direction' = p_direction)
    ))
  order by r.generated_at desc, r.id desc
  limit 21 offset greatest(p_offset, 0);
$$;

revoke all on function public.search_wallet_risk_reports(uuid, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.search_wallet_risk_reports(uuid, text, text, text, text, integer) to service_role;
