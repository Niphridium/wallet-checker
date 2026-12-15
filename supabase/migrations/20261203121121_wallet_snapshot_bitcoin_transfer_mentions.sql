-- Index the same attributed BTC legs that can be opened from a frozen graph.
create function wallet_mentions_private.index_snapshot_bitcoin_transfers(
  p_owner uuid, p_id uuid, p_version integer, p_at timestamptz, p_doc jsonb
) returns void language sql set search_path = '' as $$
  insert into public.wallet_address_mentions
    (owner_id, chain, address, source_type, source_id, version, role, tx_id, seen_at)
  select distinct p_owner, 'bitcoin',
    case when lower(ep.address) like 'bc1%' then lower(ep.address) else ep.address end,
    'case', p_id, p_version, 'graph_node', lower(tx->>'txId'), p_at
  from wallet_mentions_private.items(p_doc->'snapshots') snap
  cross join lateral wallet_mentions_private.items(snap->'graph'->'additionalBitcoinTransfers') leg
  cross join lateral wallet_mentions_private.items(leg->'transactions') tx
  cross join lateral (values (snap->>'address'), (leg->>'peer')) ep(address)
  where snap->>'chain' = 'bitcoin' and leg->>'direction' in ('in','out')
    and tx->>'txId' ~* '^[0-9a-f]{64}$'
    and (ep.address ~ '^[13][1-9A-HJ-NP-Za-km-z]{24,34}$' or lower(ep.address) ~ '^bc1[02-9ac-hj-np-z]{8,87}$')
  on conflict do nothing;
$$;

create or replace function wallet_mentions_private.index_source(
  p_owner uuid, p_type text, p_id uuid, p_version integer, p_at timestamptz, p_doc jsonb
) returns void language plpgsql set search_path = '' as $$
begin
  perform wallet_mentions_private.index_base_source(p_owner,p_type,p_id,p_version,p_at,p_doc);
  if p_type='case' then
    perform wallet_mentions_private.index_transfer_annotations(p_owner,p_id,p_version,p_at,p_doc);
    perform wallet_mentions_private.index_snapshot_bitcoin_transfers(p_owner,p_id,p_version,p_at,p_doc);
  end if;
end;
$$;

revoke all on function wallet_mentions_private.index_snapshot_bitcoin_transfers(uuid,uuid,integer,timestamptz,jsonb)
  from public, anon, authenticated, service_role;

do $$
declare r record;
begin
  for r in select c.owner_id, v.case_id, v.version, v.created_at, v.document
    from public.wallet_case_versions v join public.wallet_cases c on c.id=v.case_id
    where v.document @? '$.snapshots[*].graph.additionalBitcoinTransfers[*]' loop
    perform wallet_mentions_private.index_snapshot_bitcoin_transfers(r.owner_id,r.case_id,r.version,r.created_at,r.document);
  end loop;
end;
$$;
