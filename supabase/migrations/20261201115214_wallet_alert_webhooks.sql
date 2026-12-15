create table public.wallet_alert_webhooks (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  generation uuid not null default gen_random_uuid(),
  endpoint text not null,
  active boolean not null default true
);

create table public.wallet_alert_deliveries (
  event_id uuid primary key references public.wallet_monitor_events(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  generation uuid not null,
  chain text not null check (chain in ('tron', 'bitcoin')),
  event_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  next_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  http_status integer
);
create index wallet_alert_deliveries_due on public.wallet_alert_deliveries (next_at, event_id) where status = 'pending';
create index wallet_alert_deliveries_owner on public.wallet_alert_deliveries (owner_id, event_at desc, event_id desc);

alter table public.wallet_alert_webhooks enable row level security;
alter table public.wallet_alert_deliveries enable row level security;
revoke all on public.wallet_alert_webhooks, public.wallet_alert_deliveries from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_alert_webhooks, public.wallet_alert_deliveries to service_role;

-- An alert and its delivery are stored together. Historical alerts are never enqueued by activation.
create function public.queue_wallet_alert_delivery()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  target_generation uuid;
begin
  select generation into target_generation from public.wallet_alert_webhooks
  where owner_id = new.owner_id and active for share;
  if found then
    insert into public.wallet_alert_deliveries (event_id, owner_id, generation, chain, event_at)
    select new.id, new.owner_id, target_generation, chain, new.created_at
    from public.wallet_monitors where id = new.monitor_id and owner_id = new.owner_id
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger wallet_alert_deliveries_enqueue
after insert on public.wallet_monitor_events
for each row execute function public.queue_wallet_alert_delivery();

create function public.enable_wallet_alert_webhook(p_owner uuid, p_endpoint text)
returns uuid language sql security invoker set search_path = '' as $$
  insert into public.wallet_alert_webhooks as w (owner_id, endpoint) values (p_owner, p_endpoint)
  on conflict (owner_id) do update set generation = excluded.generation, active = true, endpoint = excluded.endpoint
  where not w.active
  returning generation;
$$;

create function public.disable_wallet_alert_webhook(p_owner uuid, p_generation uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.wallet_alert_webhooks set active = false
  where owner_id = p_owner and generation = p_generation and active;
  if not found then return false; end if;
  update public.wallet_alert_deliveries set status = 'cancelled', lease_id = null, lease_until = null
  where owner_id = p_owner and generation = p_generation and status = 'pending';
  return true;
end;
$$;

create function public.claim_wallet_alert_deliveries()
returns table(event_id uuid, owner_id uuid, generation uuid, chain text, event_at timestamptz,
              attempts integer, lease_id uuid, endpoint text)
language plpgsql security invoker set search_path = '' as $$
begin
  update public.wallet_alert_deliveries d
  set status = 'failed', lease_id = null, lease_until = null
  where d.status = 'pending' and d.attempts = 3 and d.lease_until <= now();

  return query
  with due as (
    select d.event_id, w.endpoint from public.wallet_alert_deliveries d
    join public.wallet_alert_webhooks w on w.owner_id = d.owner_id and w.generation = d.generation and w.active
    where d.status = 'pending' and d.attempts < 3 and d.next_at <= now()
      and (d.lease_until is null or d.lease_until <= now())
    order by d.next_at, d.event_id limit 20 for update of d skip locked
  )
  update public.wallet_alert_deliveries d
  set attempts = d.attempts + 1, lease_id = gen_random_uuid(), lease_until = now() + interval '5 minutes'
  from due where d.event_id = due.event_id
  returning d.event_id, d.owner_id, d.generation, d.chain, d.event_at, d.attempts, d.lease_id, due.endpoint;
end;
$$;

revoke all on function public.queue_wallet_alert_delivery(),
  public.enable_wallet_alert_webhook(uuid, text), public.disable_wallet_alert_webhook(uuid, uuid),
  public.claim_wallet_alert_deliveries() from public, anon, authenticated;
grant execute on function public.queue_wallet_alert_delivery(),
  public.enable_wallet_alert_webhook(uuid, text), public.disable_wallet_alert_webhook(uuid, uuid),
  public.claim_wallet_alert_deliveries() to service_role;
