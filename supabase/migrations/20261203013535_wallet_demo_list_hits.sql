create table public.wallet_demo_list_hits (
  entry_id uuid not null references public.wallet_named_entries(id) on delete cascade,
  application_id text not null check (application_id ~ '^DEMO-KYC-[0-9]{3}$'),
  primary key (entry_id, application_id)
);
alter table public.wallet_demo_list_hits enable row level security;
revoke all on public.wallet_demo_list_hits from public,anon,authenticated;
grant select,insert on public.wallet_demo_list_hits to service_role;

-- The server supplies the values from a known fixture. A retry cannot count the same application twice.
create function public.wallet_demo_screen(p_owner uuid, p_values jsonb, p_list uuid, p_name text, p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  target uuid := p_list;
  added integer := 0;
  matches jsonb;
begin
  if p_rows is not null then
    if target is null then
      insert into public.wallet_named_lists(owner_id,name,category)
        values (p_owner,p_name,'blacklist') returning id into target;
    else
      perform 1 from public.wallet_named_lists l
        where l.owner_id=p_owner and l.id=target and l.category='blacklist' for key share;
      if not found then return null; end if;
    end if;
    added := public.wallet_named_insert(p_owner,target,p_rows);
  end if;
  with matched as materialized (
    select m.*, e.list_id as "listId"
    from public.wallet_demo_list_matches(p_owner,p_values) m
    join public.wallet_named_entries e on e.id=m.id and e.owner_id=p_owner
    order by e.id for key share of e
  ), recorded as (
    insert into public.wallet_demo_list_hits(entry_id,application_id)
    select m.id,p_values->>'application' from matched m
    on conflict do nothing
  )
  select coalesce(jsonb_agg(m order by m.name,m.kind),'[]'::jsonb) into matches from matched m;
  return jsonb_build_object('matches',matches,'added',added,'listId',target,
    'duplicates',coalesce(jsonb_array_length(p_rows),0)-added);
end;
$$;

create function public.wallet_named_search_v2(p_owner uuid,p_list uuid,p_kind text,p_search text,p_hash text,p_offset int)
returns table (id uuid,kind text,value text,chain text,reason text,valid_until date,created_at timestamptz,total bigint,applications text[])
language sql stable security invoker set search_path='' as $$
  select r.*,array(select h.application_id from public.wallet_demo_list_hits h where h.entry_id=r.id order by h.application_id)
  from public.wallet_named_search(p_owner,p_list,p_kind,p_search,p_hash,p_offset) r
  order by r.created_at desc,r.id;
$$;
revoke all on function public.wallet_demo_screen(uuid,jsonb,uuid,text,jsonb),
 public.wallet_named_search_v2(uuid,uuid,text,text,text,int) from public,anon,authenticated;
grant execute on function public.wallet_demo_screen(uuid,jsonb,uuid,text,jsonb),
 public.wallet_named_search_v2(uuid,uuid,text,text,text,int) to service_role;
-- Row-level locking keeps an entry present until its match is recorded.
grant update (reason) on public.wallet_named_entries to service_role;
