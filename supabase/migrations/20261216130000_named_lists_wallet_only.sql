-- Named lists keep only wallet addresses. The owner is the single user of the site; the other entry kinds
-- (application, email, phone, document_number, ip, country) and the demo KYC screening that read them are gone.
-- Apply after a backup. The code already ignores rows of other kinds, so this can run after the deploy.
-- Deleting an entry also deletes its wallet_demo_list_hits rows (on delete cascade). No table is dropped.
begin;

delete from public.wallet_named_entries where kind <> 'wallet_address';

-- The previous version joined wallet_demo_list_hits for the demo application IDs. The arguments stay the
-- same so a deployed server can call it before and after this migration; p_kind and p_hash are ignored.
drop function public.wallet_named_search_v2(uuid,uuid,text,text,text,int);
create function public.wallet_named_search_v2(p_owner uuid,p_list uuid,p_kind text,p_search text,p_hash text,p_offset int)
returns table (id uuid,kind text,value text,chain text,reason text,valid_until date,created_at timestamptz,total bigint)
language sql stable security invoker set search_path='' as $$
  select e.id,e.kind,e.value,e.chain,e.reason,e.valid_until,e.created_at,count(*) over()
  from public.wallet_named_entries e
  where e.owner_id=p_owner and e.list_id=p_list and e.kind='wallet_address'
    and (p_search is null or strpos(lower(e.value),lower(p_search))>0 or strpos(lower(e.reason),lower(p_search))>0)
  order by e.created_at desc,e.id limit 20 offset greatest(0,p_offset);
$$;
revoke all on function public.wallet_named_search_v2(uuid,uuid,text,text,text,int) from public,anon,authenticated;
grant execute on function public.wallet_named_search_v2(uuid,uuid,text,text,text,int) to service_role;

commit;
