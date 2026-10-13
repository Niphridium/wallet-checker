-- Private report snapshots and user-owned monitoring. No anonymous table access.
create table if not exists public.wallet_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  chain text not null check (chain in ('tron', 'bitcoin')),
  address text not null,
  report jsonb not null,
  digest text not null,
  generated_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists wallet_reports_owner_created on public.wallet_reports(owner_id, created_at desc);
create table if not exists public.wallet_monitors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  chain text not null check (chain in ('tron', 'bitcoin')),
  address text not null,
  active boolean not null default true,
  current_report_id uuid references public.wallet_reports(id),
  last_checked_at timestamptz,
  next_check_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  unique(owner_id, chain, address)
);
create index if not exists wallet_monitors_due on public.wallet_monitors(next_check_at) where active;
create table if not exists public.wallet_monitor_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  monitor_id uuid not null references public.wallet_monitors(id) on delete cascade,
  report_id uuid not null references public.wallet_reports(id),
  changes jsonb not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists wallet_events_owner_created on public.wallet_monitor_events(owner_id, created_at desc);
alter table public.wallet_reports enable row level security;
alter table public.wallet_monitors enable row level security;
alter table public.wallet_monitor_events enable row level security;
revoke all on public.wallet_reports, public.wallet_monitors, public.wallet_monitor_events from anon, authenticated;
grant select on public.wallet_reports, public.wallet_monitors, public.wallet_monitor_events to authenticated;
grant all on public.wallet_reports, public.wallet_monitors, public.wallet_monitor_events to service_role;
create policy reports_owner_read on public.wallet_reports for select to authenticated using ((select auth.uid()) = owner_id);
create policy monitors_owner_read on public.wallet_monitors for select to authenticated using ((select auth.uid()) = owner_id);
create policy events_owner_read on public.wallet_monitor_events for select to authenticated using ((select auth.uid()) = owner_id);
create or replace function public.reject_report_update() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Saved report snapshots are immutable';
end;
$$;
create trigger wallet_reports_immutable before update on public.wallet_reports for each row execute function public.reject_report_update();
