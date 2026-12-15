alter table public.wallet_monitor_events
  add column status text not null default 'new' check (status in ('new', 'in_progress', 'closed')),
  add column case_id uuid references public.wallet_cases(id) on delete set null;

create index wallet_monitor_events_queue on public.wallet_monitor_events
  (owner_id, status, created_at desc, id desc);
create index wallet_monitor_events_case on public.wallet_monitor_events (case_id) where case_id is not null;

create table public.wallet_monitor_seen_transactions (
  monitor_id uuid not null references public.wallet_monitors(id) on delete cascade,
  tx_id text not null check (tx_id ~ '^[a-f0-9]{64}$'),
  primary key (monitor_id, tx_id)
);
alter table public.wallet_monitor_seen_transactions enable row level security;
revoke all on public.wallet_monitor_seen_transactions from public, anon, authenticated, service_role;
grant select, insert on public.wallet_monitor_seen_transactions to service_role;

insert into public.wallet_monitor_seen_transactions (monitor_id, tx_id)
select e.monitor_id, lower(tx.id)
from public.wallet_monitor_events e
cross join lateral jsonb_array_elements_text(
  case when jsonb_typeof(e.changes->'transactions') = 'array' then e.changes->'transactions' else '[]'::jsonb end
) tx(id)
where lower(tx.id) ~ '^[a-f0-9]{64}$'
on conflict do nothing;

-- -1 means the lease or baseline is stale, 0 means no change to alert on, 1 means one alert.
create function public.finish_wallet_monitor(
  p_monitor uuid, p_baseline uuid, p_lease timestamptz, p_report jsonb, p_digest text, p_changes jsonb
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  m public.wallet_monitors%rowtype;
  next_report uuid;
  new_transactions jsonb;
  changed boolean;
begin
  select * into m from public.wallet_monitors
  where id = p_monitor and active and next_check_at = p_lease and current_report_id = p_baseline
  for update;
  if not found then return -1; end if;

  if p_report->>'chain' is distinct from m.chain or p_report->>'address' is distinct from m.address
     or p_report->'complete' is distinct from 'true'::jsonb or jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'Invalid monitoring result';
  end if;

  insert into public.wallet_monitor_seen_transactions (monitor_id, tx_id)
  select m.id, lower(tx.value->>'txId')
  from public.wallet_reports r
  cross join lateral jsonb_array_elements(coalesce(r.report->'evidence', '[]'::jsonb)) tx(value)
  where r.id = p_baseline and r.owner_id = m.owner_id and lower(tx.value->>'txId') ~ '^[a-f0-9]{64}$'
  on conflict do nothing;

  with inserted as (
    insert into public.wallet_monitor_seen_transactions (monitor_id, tx_id)
    select m.id, lower(tx.id)
    from jsonb_array_elements_text(coalesce(p_changes->'transactions', '[]'::jsonb)) tx(id)
    where lower(tx.id) ~ '^[a-f0-9]{64}$'
    on conflict do nothing
    returning tx_id
  )
  select jsonb_agg(tx_id order by tx_id) into new_transactions from inserted;

  p_changes := p_changes - 'transactions';
  if new_transactions is not null then
    p_changes := p_changes || jsonb_build_object('transactions', new_transactions);
  end if;
  changed := p_changes <> '{}'::jsonb;
  if changed then
    if (select count(*) from public.wallet_reports where owner_id = m.owner_id) >= 1000 then
      raise exception 'Report limit reached';
    end if;
    insert into public.wallet_reports (owner_id, chain, address, report, digest, generated_at)
    values (m.owner_id, m.chain, m.address, p_report, p_digest, (p_report->>'generatedAt')::timestamptz)
    returning id into next_report;
    insert into public.wallet_monitor_events (owner_id, monitor_id, report_id, changes)
    values (m.owner_id, m.id, next_report, p_changes);
  end if;
  -- Make the monitor eligible before the next daily UTC cron run.
  update public.wallet_monitors
  set current_report_id = coalesce(next_report, p_baseline), last_checked_at = (p_report->>'generatedAt')::timestamptz,
      last_error = null, next_check_at = (date_trunc('day', now() at time zone 'UTC') + interval '1 day') at time zone 'UTC'
  where id = m.id;
  return changed::integer;
end;
$$;

create function public.open_wallet_monitor_case(p_owner uuid, p_event uuid, p_document jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  linked_case uuid;
begin
  select case_id into linked_case from public.wallet_monitor_events
  where id = p_event and owner_id = p_owner for update;
  if not found then return null; end if;
  if linked_case is not null then return linked_case; end if;

  linked_case := gen_random_uuid();
  if public.commit_wallet_case(p_owner, linked_case, 0, p_document) <> 1 then
    raise exception 'Case creation failed';
  end if;
  update public.wallet_monitor_events
  set case_id = linked_case, status = case when status = 'new' then 'in_progress' else status end
  where id = p_event and owner_id = p_owner;
  return linked_case;
end;
$$;

revoke all on function public.finish_wallet_monitor(uuid, uuid, timestamptz, jsonb, text, jsonb) from public, anon, authenticated;
revoke all on function public.open_wallet_monitor_case(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.finish_wallet_monitor(uuid, uuid, timestamptz, jsonb, text, jsonb) to service_role;
grant execute on function public.open_wallet_monitor_case(uuid, uuid, jsonb) to service_role;
