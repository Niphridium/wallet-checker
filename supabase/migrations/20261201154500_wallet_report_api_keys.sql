create table public.wallet_report_api_keys (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  revoked_at timestamptz
);
create index wallet_report_api_keys_owner_active on public.wallet_report_api_keys (owner_id, created_at desc)
  where revoked_at is null;

alter table public.wallet_report_api_keys enable row level security;
revoke all on public.wallet_report_api_keys from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_report_api_keys to service_role;

create function public.create_wallet_report_api_key(p_owner uuid, p_key uuid, p_label text, p_hash text, p_days integer)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if p_days is null or p_days not in (30, 90) then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 7642));
  if (select count(*) from public.wallet_report_api_keys k
    where k.owner_id = p_owner and k.revoked_at is null and k.expires_at > now()) >= 10 then
    return 'limit';
  end if;
  insert into public.wallet_report_api_keys (id, owner_id, label, token_hash, expires_at)
  values (p_key, p_owner, p_label, p_hash, now() + make_interval(days => p_days));
  return 'created';
end;
$$;

create function public.revoke_wallet_report_api_key(p_owner uuid, p_key uuid)
returns boolean language sql security invoker set search_path = '' as $$
  with revoked as (
    update public.wallet_report_api_keys k set revoked_at = coalesce(k.revoked_at, now())
    where k.id = p_key and k.owner_id = p_owner returning k.id
  )
  select exists (select 1 from revoked);
$$;

-- Resolve the key and read the private snapshot in one database statement.
create function public.read_wallet_report_with_key(p_hash text, p_report uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((
    select case when r.id is null then jsonb_build_object('status', 'not_found')
      else jsonb_build_object('status', 'found', 'snapshot', jsonb_build_object(
        'id', r.id, 'generated_at', r.generated_at, 'digest', r.digest, 'report', r.report
      )) end
    from public.wallet_report_api_keys k
    left join public.wallet_reports r on r.id = p_report and r.owner_id = k.owner_id
    where k.token_hash = p_hash and k.revoked_at is null and k.expires_at > now()
  ), jsonb_build_object('status', 'unauthorized'));
$$;

revoke all on function public.create_wallet_report_api_key(uuid, uuid, text, text, integer),
  public.revoke_wallet_report_api_key(uuid, uuid), public.read_wallet_report_with_key(text, uuid)
  from public, anon, authenticated;
grant execute on function public.create_wallet_report_api_key(uuid, uuid, text, text, integer),
  public.revoke_wallet_report_api_key(uuid, uuid), public.read_wallet_report_with_key(text, uuid) to service_role;
