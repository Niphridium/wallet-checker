create or replace function public.finish_wallet_monitor(
  p_monitor uuid, p_baseline uuid, p_lease timestamptz, p_report jsonb, p_digest text, p_changes jsonb
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  m public.wallet_monitors%rowtype;
  next_report uuid;
  new_transactions jsonb;
  changed boolean;
  coverage_changed boolean;
begin
  select * into m from public.wallet_monitors
  where id = p_monitor and active and next_check_at = p_lease and current_report_id = p_baseline
  for update;
  if not found then return -1; end if;

  if p_report->>'chain' is distinct from m.chain or p_report->>'address' is distinct from m.address
     or p_report->'complete' is distinct from 'true'::jsonb or jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'Invalid monitoring result';
  end if;

  select (r.report->>'coverage') is distinct from (p_report->>'coverage') into coverage_changed
  from public.wallet_reports r where r.id=p_baseline and r.owner_id=m.owner_id;
  -- A different scope establishes a new baseline. Keep genuine transaction and personal-list changes.
  if coverage_changed then p_changes := p_changes - 'risk'; end if;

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
  if changed or coverage_changed then
    if (select count(*) from public.wallet_reports where owner_id = m.owner_id) >= 1000 then
      raise exception 'Report limit reached';
    end if;
    insert into public.wallet_reports (owner_id, chain, address, report, digest, generated_at)
    values (m.owner_id, m.chain, m.address, p_report, p_digest, (p_report->>'generatedAt')::timestamptz)
    returning id into next_report;
    if changed then
      insert into public.wallet_monitor_events (owner_id, monitor_id, report_id, changes)
      values (m.owner_id, m.id, next_report, p_changes);
    end if;
  end if;
  -- Make the monitor eligible before the next daily UTC cron run.
  update public.wallet_monitors
  set current_report_id = coalesce(next_report, p_baseline), last_checked_at = (p_report->>'generatedAt')::timestamptz,
      last_error = null, next_check_at = (date_trunc('day', now() at time zone 'UTC') + interval '1 day') at time zone 'UTC'
  where id = m.id;
  return changed::integer;
end;
$$;

