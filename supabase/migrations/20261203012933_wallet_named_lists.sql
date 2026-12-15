create table public.wallet_named_lists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  category text not null check (category in ('blacklist','trusted','custom')),
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);
create unique index wallet_named_lists_name on public.wallet_named_lists(owner_id, lower(trim(name)));
create table public.wallet_named_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  list_id uuid not null,
  kind text not null check (kind in ('wallet_address','email','phone','country','ip','document_number','application')),
  value text not null check (length(value) between 1 and 254),
  chain text check (chain in ('tron','bitcoin')),
  reason text not null default '' check (length(reason)<=500),
  valid_until date,
  created_at timestamptz not null default now(),
  foreign key (owner_id, list_id) references public.wallet_named_lists(owner_id,id) on delete cascade,
  check ((kind='wallet_address')=(chain is not null)),
  check (kind <> 'document_number' or value ~ '^[a-f0-9]{64}$'),
  unique(list_id,kind,value)
);
create index wallet_named_entries_owner_lookup on public.wallet_named_entries(owner_id,kind,value);
alter table public.wallet_named_lists enable row level security;
alter table public.wallet_named_entries enable row level security;
revoke all on public.wallet_named_lists, public.wallet_named_entries from public, anon, authenticated;
grant select, insert, delete on public.wallet_named_lists, public.wallet_named_entries to service_role;
grant update (name) on public.wallet_named_lists to service_role;

create function public.wallet_named_list_summary(p_owner uuid)
returns table (id uuid, name text, category text, entries bigint)
language sql stable security invoker set search_path='' as $$
  select l.id,l.name,l.category,count(e.id)
  from public.wallet_named_lists l left join public.wallet_named_entries e on e.list_id=l.id
  where l.owner_id=p_owner group by l.id order by l.created_at, l.id;
$$;

create function public.wallet_named_search(p_owner uuid,p_list uuid,p_kind text,p_search text,p_hash text,p_offset int)
returns table (id uuid, kind text, value text, chain text, reason text, valid_until date, created_at timestamptz, total bigint)
language sql stable security invoker set search_path='' as $$
  select e.id, e.kind, case when e.kind <> 'document_number' then e.value end, e.chain, e.reason,
    e.valid_until, e.created_at, count(*) over()
  from public.wallet_named_entries e
  where e.owner_id=p_owner and e.list_id=p_list and (p_kind is null or e.kind=p_kind)
    and (p_search is null and p_hash is null
      or (e.kind='document_number' and e.value=p_hash)
      or (e.kind<>'document_number' and strpos(lower(e.value),lower(p_search))>0)
      or strpos(lower(e.reason),lower(p_search))>0)
  order by e.created_at desc,e.id limit 20 offset greatest(0,p_offset);
$$;

create function public.wallet_named_insert(p_owner uuid,p_list uuid,p_rows jsonb)
returns int language plpgsql security invoker set search_path='' as $$
declare added int;
begin
  perform 1 from public.wallet_named_lists l where l.id=p_list and l.owner_id=p_owner for key share;
  if not found then return -1; end if;
  insert into public.wallet_named_entries(owner_id,list_id,kind,value,chain,reason,valid_until)
    select p_owner,p_list,r.kind,r.value,r.chain,r.reason,r.valid_until
    from jsonb_to_recordset(p_rows) r(kind text,value text,chain text,reason text,valid_until date)
    on conflict(list_id,kind,value) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

create function public.wallet_named_matches(p_owner uuid,p_chain text,p_addresses text[])
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('listId',l.id,'chain',e.chain,'address',e.value,
    'category',l.category,'label',l.name,'reason',e.reason,'source','','updated_at',e.created_at,
    'valid_until',e.valid_until) order by l.id,e.id),'[]'::jsonb)
  from public.wallet_named_entries e join public.wallet_named_lists l on e.list_id=l.id
  where e.owner_id=p_owner and e.kind='wallet_address' and e.chain=p_chain and e.value=any(p_addresses)
    and (e.valid_until is null or e.valid_until >= (now() at time zone 'UTC')::date);
$$;
revoke all on function public.wallet_named_list_summary(uuid), public.wallet_named_search(uuid,uuid,text,text,text,int),
 public.wallet_named_insert(uuid,uuid,jsonb), public.wallet_named_matches(uuid,text,text[]) from public, anon, authenticated;
grant execute on function public.wallet_named_list_summary(uuid), public.wallet_named_search(uuid,uuid,text,text,text,int),
 public.wallet_named_insert(uuid,uuid,jsonb), public.wallet_named_matches(uuid,text,text[]) to service_role;

create function public.wallet_demo_list_matches(p_owner uuid, p_values jsonb)
returns table (id uuid, name text, category text, kind text, reason text)
language sql stable security invoker set search_path='' as $$
  select e.id,l.name,l.category,e.kind,e.reason
  from public.wallet_named_entries e join public.wallet_named_lists l on l.id=e.list_id
  where e.owner_id=p_owner and (e.valid_until is null or e.valid_until >= (now() at time zone 'UTC')::date)
    and case when e.kind='ip' then (p_values->>'ip')::inet <<= e.value::inet
             else e.value=p_values->>e.kind end
  order by l.name,e.kind;
$$;
revoke all on function public.wallet_demo_list_matches(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.wallet_demo_list_matches(uuid,jsonb) to service_role;
