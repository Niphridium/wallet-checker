-- Opt-in only. A changed account email requires fresh consent.
create table public.wallet_alert_email (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  generation uuid not null default gen_random_uuid(),
  locale text not null check (locale in ('ru','en')),
  email_hash text not null,
  since_at timestamptz not null default clock_timestamp(),
  cutoff timestamptz,
  lease uuid,
  lease_until timestamptz,
  accepted_at timestamptz,
  last_failed boolean not null default false
);
alter table public.wallet_alert_email enable row level security;
revoke all on public.wallet_alert_email from public, anon, authenticated;
grant select, insert, update, delete on public.wallet_alert_email to service_role;

create function public.claim_wallet_alert_email()
returns table(owner_id uuid, generation uuid, lease uuid, cutoff timestamptz)
language sql security invoker set search_path = '' as $$
  with eligible as (
    select s.owner_id from public.wallet_alert_email s
    where (s.lease_until is null or s.lease_until < now())
      and (s.accepted_at is null or s.accepted_at < date_trunc('day',now(),'UTC'))
      and exists (select 1 from public.wallet_monitor_events e
        where e.owner_id=s.owner_id and e.status='new' and e.created_at >= s.since_at and e.created_at < now())
    order by s.since_at, s.owner_id limit 10 for update skip locked
  )
  update public.wallet_alert_email s set lease=gen_random_uuid(), lease_until=now()+interval '5 minutes',
    cutoff=now() from eligible c where s.owner_id=c.owner_id
  returning s.owner_id,s.generation,s.lease,s.cutoff
$$;
revoke all on function public.claim_wallet_alert_email() from public,anon,authenticated;
grant execute on function public.claim_wallet_alert_email() to service_role;
