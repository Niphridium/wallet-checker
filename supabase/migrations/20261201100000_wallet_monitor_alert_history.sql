alter table public.wallet_monitor_events
  add column status_revision integer not null default 0 check (status_revision >= 0),
  add column close_reason text check (
    close_reason is null or (status = 'closed' and char_length(btrim(close_reason)) between 1 and 500)
  );

create table public.wallet_monitor_alert_history (
  alert_id uuid not null references public.wallet_monitor_events(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  previous_status text not null check (previous_status in ('new', 'in_progress', 'closed')),
  status text not null check (status in ('new', 'in_progress', 'closed') and status <> previous_status),
  reason text check (reason is null or (status = 'closed' and char_length(btrim(reason)) between 1 and 500)),
  changed_at timestamptz not null default statement_timestamp(),
  primary key (alert_id, revision)
);

create index wallet_monitor_alert_history_owner on public.wallet_monitor_alert_history(owner_id);
alter table public.wallet_monitor_alert_history enable row level security;
revoke all on public.wallet_monitor_alert_history from public, anon, authenticated, service_role;
grant select on public.wallet_monitor_alert_history to authenticated, service_role;
create policy wallet_monitor_alert_history_owner_read on public.wallet_monitor_alert_history
  for select to authenticated using ((select auth.uid()) = owner_id);

-- Also record status changes caused by opening a case and by older deployed clients.
-- Leave pre-migration events untouched. Their previous status changes are unknown.
create function public.record_wallet_monitor_alert_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.status_revision := old.status_revision + 1;
  if new.status <> 'closed' then new.close_reason := null; end if;
  insert into public.wallet_monitor_alert_history (alert_id, owner_id, revision, previous_status, status, reason)
    values (old.id, old.owner_id, new.status_revision, old.status, new.status, new.close_reason);
  return new;
end;
$$;

revoke all on function public.record_wallet_monitor_alert_status() from public, anon, authenticated, service_role;
create trigger record_wallet_monitor_alert_status before update of status on public.wallet_monitor_events
  for each row when (old.status is distinct from new.status)
  execute function public.record_wallet_monitor_alert_status();

create function public.set_wallet_monitor_alert_status(
  p_owner uuid, p_alert uuid, p_revision integer, p_status text, p_reason text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  existing public.wallet_monitor_events%rowtype;
  reason text := nullif(btrim(p_reason, E' \t\n\r'), '');
begin
  if p_revision is null or p_revision < 0 or p_status is null
    or p_status not in ('new', 'in_progress', 'closed')
    or (p_status = 'closed' and (reason is null or char_length(reason) > 500))
    or (p_status <> 'closed' and reason is not null) then
    return 'invalid_alert';
  end if;

  select * into existing from public.wallet_monitor_events
    where id = p_alert and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;

  if existing.status = p_status and existing.close_reason is not distinct from reason
    and existing.status_revision::bigint - p_revision in (0, 1) then
    return 'ok';
  end if;
  if existing.status_revision <> p_revision or existing.status = p_status then return 'conflict'; end if;

  update public.wallet_monitor_events set status = p_status, close_reason = reason
    where id = p_alert and owner_id = p_owner;
  return 'ok';
end;
$$;

revoke all on function public.set_wallet_monitor_alert_status(uuid, uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.set_wallet_monitor_alert_status(uuid, uuid, integer, text, text) to service_role;
