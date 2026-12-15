-- Unlisted snapshots shared by public report pages and PDF downloads.
create table if not exists public.wallet_check_snapshots (
  id uuid primary key,
  payload text not null,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null
);

create index if not exists wallet_check_snapshots_expiry
  on public.wallet_check_snapshots (expires_at);

alter table public.wallet_check_snapshots enable row level security;
revoke all on public.wallet_check_snapshots from public, anon, authenticated, service_role;
grant select, insert, delete on public.wallet_check_snapshots to service_role;
