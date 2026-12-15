create table public.wallet_address_mentions (
  owner_id uuid not null references auth.users(id) on delete cascade,
  chain text not null check (chain in ('tron','bitcoin')),
  address text not null,
  source_type text not null check (source_type in ('report','case','alert','personal_list')),
  source_id uuid not null,
  version integer not null default 0,
  tx_id text not null default '',
  role text not null check (role in ('checked','counterparty','graph_node','path_node','monitored','listed')),
  seen_at timestamptz not null,
  primary key (owner_id, source_type, source_id, version, chain, address, role, tx_id)
);
create index wallet_address_mentions_lookup on public.wallet_address_mentions
  (owner_id, chain, address, seen_at desc, source_type, source_id, version, role, tx_id);
alter table public.wallet_address_mentions enable row level security;
revoke all on public.wallet_address_mentions from public, anon, authenticated, service_role;
grant select, insert, delete on public.wallet_address_mentions to service_role;

create schema if not exists wallet_mentions_private;
revoke all on schema wallet_mentions_private from public, anon, authenticated;
grant usage on schema wallet_mentions_private to service_role;

create function wallet_mentions_private.items(p_value jsonb) returns setof jsonb
language sql immutable set search_path = '' as $$
  select value from jsonb_array_elements(case when jsonb_typeof(p_value)='array' then p_value else '[]'::jsonb end);
$$;

create function wallet_mentions_private.report_hits(p_report jsonb)
returns table(address text, role text, tx text)
language sql immutable set search_path = '' as $$
  select p_report->>'address', 'checked', ''
  union all
  select party->>'address', 'counterparty', ''
  from wallet_mentions_private.items(p_report->'counterparties') party
  union all
  select endpoint, case when endpoint=p_report->>'address' then 'checked' else 'counterparty' end, evidence->>'txId'
  from wallet_mentions_private.items(p_report->'evidence') evidence
  cross join lateral (
    select evidence->'from'->>0 as endpoint
    where evidence->>'attribution'='direct' and evidence->>'asset'='USDT' and p_report->>'chain'='tron'
    union all
    select evidence->'to'->>0
    where evidence->>'attribution'='direct' and evidence->>'asset'='USDT' and p_report->>'chain'='tron'
    union all
    select ep.address
    from wallet_mentions_private.items(evidence->'transfers') leg
    cross join lateral (values (leg->>'from'),(leg->>'to')) ep(address)
    where evidence->>'asset'='BTC' and p_report->>'chain'='bitcoin'
  ) endpoints;
$$;

create function wallet_mentions_private.index_source(
  p_owner uuid, p_type text, p_id uuid, p_version integer, p_at timestamptz, p_doc jsonb
) returns void language sql set search_path = '' as $$
  delete from public.wallet_address_mentions
  where owner_id=p_owner and source_type=p_type and source_id=p_id and version=p_version;

  insert into public.wallet_address_mentions (owner_id,chain,address,source_type,source_id,version,role,tx_id,seen_at)
  select distinct p_owner, shape.chain,
    case when lower(f.address) like 'bc1%' then lower(f.address) else f.address end,
    p_type,p_id,p_version,f.role,case when lower(f.tx) ~ '^[a-f0-9]{64}$' then lower(f.tx) else '' end,p_at
  from (
    select p_doc->>'chain' as hint, h.address, h.role, h.tx
    from wallet_mentions_private.report_hits(p_doc) h where p_type='report'
    union all
    select a->>'chain', a->>'address', 'checked', '' from wallet_mentions_private.items(p_doc->'addresses') a where p_type='case'
    union all
    select null, n->>'address', 'graph_node', ''
    from wallet_mentions_private.items(p_doc->'snapshots') s
    cross join lateral wallet_mentions_private.items(s->'graph'->'nodes') n where p_type='case'
    union all
    select s->>'chain', ep.address, 'graph_node', tx->>'txId'
    from wallet_mentions_private.items(p_doc->'snapshots') s
    cross join lateral wallet_mentions_private.items(s->'graph'->'edges') e
    cross join lateral wallet_mentions_private.items(e->'transactions') tx
    cross join lateral (values (e->>'source'),(e->>'target')) endpoint(id)
    cross join lateral (select substring(endpoint.id from 3) as address where endpoint.id like 'a:%') ep
    where p_type='case' and e->>'kind'='transfer'
    union all
    select r->>'chain', h.address, h.role, h.tx
    from wallet_mentions_private.items(p_doc->'deepChecks') r
    cross join lateral wallet_mentions_private.report_hits(r) h where p_type='case'
    union all
    select p->>'chain', ep.address, 'path_node', hop->>'txId'
    from wallet_mentions_private.items(p_doc->'paths') p
    cross join lateral wallet_mentions_private.items(p->'hops') hop
    cross join lateral (values (hop->>'from'),(hop->>'to')) ep(address) where p_type='case'
    union all
    select p_doc->>'chain', p_doc->>'address', 'monitored', '' where p_type='alert'
    union all
    select p_doc->>'chain', p_doc->>'address', 'monitored', tx #>> '{}'
    from wallet_mentions_private.items(p_doc->'changes'->'transactions') tx where p_type='alert'
    union all
    select p_doc->>'chain', h.address, h.role, h.tx
    from wallet_mentions_private.report_hits(p_doc->'report') h
    where p_type='alert' and p_doc->'changes'->'transactions' ? h.tx and h.role='counterparty'
    union all
    select p_doc->>'chain', p_doc->>'address', 'listed', ''
    where p_type='personal_list' and p_doc->'active'='true'::jsonb
  ) f
  cross join lateral (select case
    when f.address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$' then 'tron'
    when f.address ~ '^[13][1-9A-HJ-NP-Za-km-z]{24,34}$' or lower(f.address) ~ '^bc1[02-9ac-hj-np-z]{8,87}$' then 'bitcoin'
  end as chain) shape
  where shape.chain is not null and (f.hint is null or f.hint=shape.chain)
  on conflict do nothing;
$$;

create function wallet_mentions_private.sync() returns trigger language plpgsql set search_path = '' as $$
declare
  subject_owner uuid;
  source_version integer := 0;
  seen timestamptz;
  source text;
  id uuid;
  doc jsonb;
  payload jsonb := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  subject_owner := (payload->>'owner_id')::uuid;
  id := (payload->>'id')::uuid;
  if tg_table_name='wallet_reports' then
    source := 'report'; seen := new.generated_at;
    if tg_op<>'DELETE' then doc := new.report || jsonb_build_object('chain', new.chain, 'address', new.address); end if;
  elsif tg_table_name='wallet_case_versions' then
    source := 'case'; id := (payload->>'case_id')::uuid;
    source_version := (payload->>'version')::integer;
    select owner_id into subject_owner from public.wallet_cases where wallet_cases.id=(payload->>'case_id')::uuid;
    seen := new.created_at; doc := new.document;
  elsif tg_table_name='wallet_monitor_events' then
    source := 'alert'; seen := new.created_at;
    if tg_op<>'DELETE' then
      select jsonb_build_object('chain',m.chain,'address',m.address,'changes',new.changes,'report',r.report || jsonb_build_object('chain',m.chain,'address',m.address))
      into doc from public.wallet_monitors m
      join public.wallet_reports r on r.id=new.report_id and r.owner_id=new.owner_id
      where m.id=new.monitor_id and m.owner_id=new.owner_id;
    end if;
  else
    source := 'personal_list'; seen := new.updated_at; doc := to_jsonb(new);
  end if;
  if tg_op='DELETE' then
    delete from public.wallet_address_mentions w where w.source_type=source and w.source_id=id and w.version=source_version
      and (w.owner_id=subject_owner or source='case' and subject_owner is null);
    return old;
  end if;
  if subject_owner is not null and doc is not null then
    perform wallet_mentions_private.index_source(subject_owner,source,id,source_version,seen,doc);
  end if;
  return new;
end;
$$;

create trigger wallet_report_mentions after insert or delete on public.wallet_reports
for each row execute function wallet_mentions_private.sync();
create trigger wallet_case_version_mentions after insert or delete on public.wallet_case_versions
for each row execute function wallet_mentions_private.sync();
create trigger wallet_monitor_event_mentions after insert or delete or update of changes,report_id on public.wallet_monitor_events
for each row execute function wallet_mentions_private.sync();
create trigger wallet_personal_address_mentions after insert or delete or update on public.wallet_personal_addresses
for each row execute function wallet_mentions_private.sync();

-- Install and backfill in one migration. The trigger DDL blocks concurrent writes to these sources
-- until the migration commits, so fresh writes cannot be overwritten by historical rows.
do $$
declare r record;
begin
  for r in select id,owner_id,report,chain,address,generated_at from public.wallet_reports loop
    perform wallet_mentions_private.index_source(r.owner_id,'report',r.id,0,r.generated_at,
      r.report || jsonb_build_object('chain',r.chain,'address',r.address));
  end loop;
  for r in select c.owner_id,v.case_id,v.version,v.created_at,v.document
    from public.wallet_case_versions v join public.wallet_cases c on c.id=v.case_id loop
    perform wallet_mentions_private.index_source(r.owner_id,'case',r.case_id,r.version,r.created_at,r.document);
  end loop;
  for r in select e.id,e.owner_id,e.created_at,jsonb_build_object('chain',m.chain,'address',m.address,'changes',e.changes,'report',s.report || jsonb_build_object('chain',m.chain,'address',m.address)) doc
    from public.wallet_monitor_events e join public.wallet_monitors m on m.id=e.monitor_id and m.owner_id=e.owner_id
    join public.wallet_reports s on s.id=e.report_id and s.owner_id=e.owner_id loop
    perform wallet_mentions_private.index_source(r.owner_id,'alert',r.id,0,r.created_at,r.doc);
  end loop;
  for r in select a.id,a.owner_id,a.updated_at,to_jsonb(a) doc from public.wallet_personal_addresses a loop
    perform wallet_mentions_private.index_source(r.owner_id,'personal_list',r.id,0,r.updated_at,r.doc);
  end loop;
end;
$$;
