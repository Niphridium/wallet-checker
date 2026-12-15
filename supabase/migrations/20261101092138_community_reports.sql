-- Community reports (MVP, TRON). Only verified reports are ever exposed, and only via server routes.
create table if not exists public.community_moderators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'moderator' check (role in ('moderator', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.community_reports (
  id uuid primary key default gen_random_uuid(),
  public_id text unique not null default ('WCR-' || to_char(now(), 'YYYY') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6))),
  chain text not null check (chain in ('tron')),
  address text not null,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending_review' check (status in ('pending_review','needs_info','verified','rejected','rejected_auto','disputed','retracted','withdrawn','expired')),
  category text not null check (category in ('investment_scam','pig_butchering','phishing_drainer','fake_exchange','impersonation','fake_otc_p2p','address_poisoning','ransomware','sextortion','other')),
  severity text check (severity in ('critical','high','medium','low')),
  severity_suggested text check (severity_suggested in ('critical','high','medium','low')),
  title text not null check (char_length(title) between 10 and 140),
  description text not null check (char_length(description) between 80 and 5000),
  amount_lost_usd numeric(18,2),
  incident_at date,
  scam_urls text[] not null default '{}',
  protected_address boolean not null default false,
  auto_reason text,
  rejection_code text,
  moderator_note text,
  verified_at timestamptz,
  verified_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (reporter_id, chain, address)
);
create index if not exists community_reports_address on public.community_reports(chain, address, status);
create index if not exists community_reports_queue on public.community_reports(status, created_at);
create index if not exists community_reports_reporter on public.community_reports(reporter_id, created_at desc);

create table if not exists public.community_evidence (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.community_reports(id) on delete cascade,
  kind text not null check (kind in ('tx', 'url')),
  tx_hash text,
  url text,
  onchain_status text check (onchain_status in ('ok', 'not_found', 'no_link', 'failed')),
  onchain jsonb,
  created_at timestamptz not null default now(),
  unique (report_id, tx_hash)
);
create index if not exists community_evidence_tx on public.community_evidence(tx_hash);

-- Append-only log of every status change.
create table if not exists public.community_actions (
  id bigserial primary key,
  report_id uuid not null references public.community_reports(id) on delete cascade,
  actor_id uuid references auth.users(id),
  action text not null,
  from_status text,
  to_status text,
  reason_code text,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists community_actions_report on public.community_actions(report_id, created_at);

alter table public.community_moderators enable row level security;
alter table public.community_reports enable row level security;
alter table public.community_evidence enable row level security;
alter table public.community_actions enable row level security;
revoke all on public.community_moderators, public.community_reports, public.community_evidence, public.community_actions from anon, authenticated;
grant all on public.community_moderators, public.community_reports, public.community_evidence, public.community_actions to service_role;
grant usage, select on sequence public.community_actions_id_seq to service_role;

create or replace function public.community_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;
create trigger community_reports_touch before update on public.community_reports for each row execute function public.community_touch();

create or replace function public.community_actions_append_only() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'community_actions is append-only'; end; $$;
create trigger community_actions_immutable before update on public.community_actions for each row execute function public.community_actions_append_only();
