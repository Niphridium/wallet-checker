begin;
create table if not exists public.wallet_personal_addresses (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 chain text not null check(chain in ('tron','bitcoin')), address text not null,
 category text not null check(category in ('blacklist','trusted')), label text not null check(length(label) between 1 and 120),
 reason text not null default '' check(length(reason)<=500), source text not null default '' check(length(source)<=200),
 active boolean not null default true, updated_at timestamptz not null default now(), unique(owner_id,chain,address)
);
alter table public.wallet_personal_addresses enable row level security;
revoke all on public.wallet_personal_addresses from anon, authenticated;
grant select on public.wallet_personal_addresses to authenticated;
grant all on public.wallet_personal_addresses to service_role;
drop policy if exists personal_addresses_owner_read on public.wallet_personal_addresses;
create policy personal_addresses_owner_read on public.wallet_personal_addresses for select to authenticated using ((select auth.uid())=owner_id);
create table if not exists public.wallet_source_snapshots (
 id text primary key check(id='ofac'), payload jsonb not null, fetched_at timestamptz not null, last_attempt_at timestamptz not null default now(), last_error text
);
alter table public.wallet_source_snapshots enable row level security;
revoke all on public.wallet_source_snapshots from anon, authenticated;
grant all on public.wallet_source_snapshots to service_role;
create or replace function public.import_wallet_personal_addresses(p_owner uuid, p_rows jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare total integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 1));
 if jsonb_array_length(p_rows)>1000 then raise exception 'Maximum 1000 rows per import'; end if;
 select count(*) into total from public.wallet_personal_addresses where owner_id=p_owner and active;
 if total+(select count(*) from jsonb_to_recordset(p_rows) as r(chain text,address text) where not exists(select 1 from public.wallet_personal_addresses a where a.owner_id=p_owner and a.chain=r.chain and a.address=r.address and a.active))>5000 then raise exception 'Maximum 5000 active addresses'; end if;
 insert into public.wallet_personal_addresses(owner_id,chain,address,category,label,reason,source)
 select p_owner,r.chain,r.address,r.category,r.label,r.reason,r.source from jsonb_to_recordset(p_rows) as r(chain text,address text,category text,label text,reason text,source text)
 on conflict(owner_id,chain,address) do update set category=excluded.category,label=excluded.label,reason=excluded.reason,source=excluded.source,active=true,updated_at=now();
 return jsonb_array_length(p_rows);
end; $$;
revoke all on function public.import_wallet_personal_addresses(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.import_wallet_personal_addresses(uuid,jsonb) to service_role;
commit;
