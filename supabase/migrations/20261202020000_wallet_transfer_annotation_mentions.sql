-- Keep an annotation searchable in its saved version even if its edge has been removed.
lock table public.wallet_case_versions in share row exclusive mode;
alter table public.wallet_address_mentions
  add column annotation_ids text[],
  drop constraint wallet_address_mentions_role_check,
  add check (role in ('checked','counterparty','graph_node','path_node','monitored','listed',
                      'annotation_sender','annotation_recipient'));

create function wallet_mentions_private.index_transfer_annotations(
  p_owner uuid, p_id uuid, p_version integer, p_at timestamptz, p_doc jsonb
) returns void language sql set search_path = '' as $$
  insert into public.wallet_address_mentions
    (owner_id, source_type, source_id, version, seen_at, chain, address, role, tx_id, annotation_ids)
  select p_owner, 'case', p_id, p_version, p_at, chain, address, role, tx_id, array_agg(distinct id order by id)
  from (
    select note->>'id' as id, lower(transfer->>'txId') as tx_id, ep.role,
      case transfer->>'asset' when 'USDT' then 'tron' when 'BTC' then 'bitcoin' end as chain,
      case when lower(ep.address) like 'bc1%' then lower(ep.address) else ep.address end as address
    from wallet_mentions_private.items(p_doc->'annotations') note
    cross join lateral (select note->'transfer' as transfer) t
    cross join lateral (values ('annotation_sender', transfer->>'from'),
                               ('annotation_recipient', transfer->>'to')) ep(role,address)
    where note->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and transfer->>'txId' ~* '^[0-9a-f]{64}$'
  ) hits
  where (chain='tron' and address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')
     or (chain='bitcoin' and (address ~ '^[13][1-9A-HJ-NP-Za-km-z]{24,34}$' or address ~ '^bc1[02-9ac-hj-np-z]{8,87}$'))
  group by chain, address, role, tx_id;
$$;

alter function wallet_mentions_private.index_source(uuid,text,uuid,integer,timestamptz,jsonb) rename to index_base_source;
create function wallet_mentions_private.index_source(
  p_owner uuid, p_type text, p_id uuid, p_version integer, p_at timestamptz, p_doc jsonb
) returns void language plpgsql set search_path = '' as $$
begin
  perform wallet_mentions_private.index_base_source(p_owner,p_type,p_id,p_version,p_at,p_doc);
  if p_type='case' then
    perform wallet_mentions_private.index_transfer_annotations(p_owner,p_id,p_version,p_at,p_doc);
  end if;
end;
$$;
revoke all on function wallet_mentions_private.index_transfer_annotations(uuid,uuid,integer,timestamptz,jsonb),
  wallet_mentions_private.index_source(uuid,text,uuid,integer,timestamptz,jsonb) from public, anon, authenticated, service_role;

do $$
declare r record;
begin
  for r in select c.owner_id, v.case_id, v.version, v.created_at, v.document
    from public.wallet_case_versions v join public.wallet_cases c on c.id=v.case_id
    where v.document @? '$.annotations[*].transfer' loop
    perform wallet_mentions_private.index_transfer_annotations(r.owner_id,r.case_id,r.version,r.created_at,r.document);
  end loop;
end;
$$;
