create function public.mutate_wallet_personal_address(
  p_owner uuid, p_action text, p_entry uuid, p_updated_at timestamptz, p_row jsonb
) returns table (outcome text, entry_id uuid)
language plpgsql security invoker set search_path = '' as $$
declare
  current_entry public.wallet_personal_addresses%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 1));
  if p_action = 'add' then
    select * into current_entry from public.wallet_personal_addresses a
    where a.owner_id = p_owner and a.chain = p_row->>'chain' and a.address = p_row->>'address';
    if current_entry.active then
      return query select 'already_exists'::text, current_entry.id;
      return;
    end if;
    if (select count(*) from public.wallet_personal_addresses a where a.owner_id = p_owner and a.active) >= 5000 then
      return query select 'list_limit'::text, null::uuid;
      return;
    end if;
    perform public.import_wallet_personal_addresses(p_owner, jsonb_build_array(p_row));
    return query select 'saved'::text, a.id from public.wallet_personal_addresses a
      where a.owner_id = p_owner and a.chain = p_row->>'chain' and a.address = p_row->>'address';
    return;
  end if;

  select * into current_entry from public.wallet_personal_addresses a
  where a.owner_id = p_owner and a.id = p_entry and a.active for update;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if (p_action = 'edit' or p_updated_at is not null) and p_updated_at is distinct from current_entry.updated_at then
    return query select 'conflict'::text, current_entry.id;
    return;
  end if;
  if p_action = 'edit' then
    update public.wallet_personal_addresses a
    set category = p_row->>'category', label = p_row->>'label', reason = p_row->>'reason', source = p_row->>'source',
      updated_at = greatest(clock_timestamp(), current_entry.updated_at + interval '1 microsecond')
    where a.owner_id = p_owner and a.id = current_entry.id;
  elsif p_action = 'remove' then
    update public.wallet_personal_addresses a
    set active = false, updated_at = greatest(clock_timestamp(), current_entry.updated_at + interval '1 microsecond')
    where a.owner_id = p_owner and a.id = current_entry.id;
  else
    raise exception 'Unsupported personal list action';
  end if;
  return query select 'saved'::text, current_entry.id;
end;
$$;

create function public.list_wallet_personal_addresses(
  p_owner uuid, p_chain text, p_category text, p_query text, p_offset integer
) returns table (
  id uuid, chain text, address text, category text, label text, reason text, source text, updated_at timestamptz, total bigint
)
language sql stable security invoker set search_path = '' as $$
  select a.id, a.chain, a.address, a.category, a.label, a.reason, a.source, a.updated_at, count(*) over ()
  from public.wallet_personal_addresses a
  where a.owner_id = p_owner and a.active
    and (p_chain is null or a.chain = p_chain)
    and (p_category is null or a.category = p_category)
    and (p_query is null or strpos(lower(a.address), lower(p_query)) > 0
      or strpos(lower(a.label), lower(p_query)) > 0 or strpos(lower(a.reason), lower(p_query)) > 0)
  order by a.updated_at desc, a.id desc
  limit 21 offset greatest(p_offset, 0);
$$;

revoke all on function public.mutate_wallet_personal_address(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.mutate_wallet_personal_address(uuid, text, uuid, timestamptz, jsonb) to service_role;
revoke all on function public.list_wallet_personal_addresses(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.list_wallet_personal_addresses(uuid, text, text, text, integer) to service_role;
