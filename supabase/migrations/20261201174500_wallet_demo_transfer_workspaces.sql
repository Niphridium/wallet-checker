create table public.wallet_demo_transfer_workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object')
);
alter table public.wallet_demo_transfer_workspaces enable row level security;
revoke all on public.wallet_demo_transfer_workspaces from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_demo_transfer_workspaces to service_role;
