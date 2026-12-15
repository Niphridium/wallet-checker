alter table public.wallet_report_api_keys
  add column scope text not null default 'reports:read'
  check (scope in ('reports:read', 'transactions:read'));

create function public.create_wallet_report_api_key(p_owner uuid, p_key uuid, p_label text, p_hash text, p_days integer, p_scope text)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if p_days is null or p_days not in (30, 90)
    or p_scope is null or p_scope not in ('reports:read', 'transactions:read') then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 7642));
  if (select count(*) from public.wallet_report_api_keys k
    where k.owner_id = p_owner and k.revoked_at is null and k.expires_at > now()) >= 10 then
    return 'limit';
  end if;
  insert into public.wallet_report_api_keys (id, owner_id, label, token_hash, expires_at, scope)
  values (p_key, p_owner, p_label, p_hash, now() + make_interval(days => p_days), p_scope);
  return 'created';
end;
$$;

-- Keep the creation contract for clients using the original reports-only API.
create or replace function public.create_wallet_report_api_key(p_owner uuid, p_key uuid, p_label text, p_hash text, p_days integer)
returns text language sql security invoker set search_path = '' as $$
  select public.create_wallet_report_api_key(p_owner, p_key, p_label, p_hash, p_days, 'reports:read');
$$;

create or replace function public.read_wallet_report_with_key(p_hash text, p_report uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((
    select case when k.scope <> 'reports:read' then jsonb_build_object('status', 'forbidden')
      when r.id is null then jsonb_build_object('status', 'not_found')
      else jsonb_build_object('status', 'found', 'snapshot', jsonb_build_object(
        'id', r.id, 'generated_at', r.generated_at, 'digest', r.digest, 'report', r.report
      )) end
    from public.wallet_report_api_keys k
    left join public.wallet_reports r on r.id = p_report and r.owner_id = k.owner_id and k.scope = 'reports:read'
    where k.token_hash = p_hash and k.revoked_at is null and k.expires_at > now()
  ), jsonb_build_object('status', 'unauthorized'));
$$;

create function public.read_wallet_transaction_with_key(p_hash text, p_transaction uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((
    select case when k.scope <> 'transactions:read' then jsonb_build_object('status', 'forbidden')
      when t.id is null then jsonb_build_object('status', 'not_found')
      else jsonb_build_object('status', 'found', 'snapshot', jsonb_build_object(
        'id', t.id, 'observedAt', t.observed_at, 'result', t.result
      )) end
    from public.wallet_report_api_keys k
    left join public.wallet_transaction_analyses t on t.id = p_transaction and t.owner_id = k.owner_id
      and k.scope = 'transactions:read'
    where k.token_hash = p_hash and k.revoked_at is null and k.expires_at > now()
  ), jsonb_build_object('status', 'unauthorized'));
$$;

revoke all on function public.create_wallet_report_api_key(uuid, uuid, text, text, integer, text),
  public.read_wallet_transaction_with_key(text, uuid) from public, anon, authenticated;
grant execute on function public.create_wallet_report_api_key(uuid, uuid, text, text, integer, text),
  public.read_wallet_transaction_with_key(text, uuid) to service_role;
