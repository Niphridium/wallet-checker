alter table public.wallet_monitors
  add column check_lease_until timestamptz;

-- Keep report, alert deduplication, scheduling and lease release in one transaction.
create function public.finish_wallet_monitor_scheduled(
  p_monitor uuid, p_baseline uuid, p_lease timestamptz, p_report jsonb, p_digest text, p_changes jsonb, p_next timestamptz
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  outcome integer;
begin
  if p_next is null or not isfinite(p_next) or p_next <= statement_timestamp() then
    raise exception 'Invalid monitoring schedule';
  end if;

  perform 1 from public.wallet_monitors
  where id = p_monitor and active and check_lease_until = p_lease and p_lease > statement_timestamp()
    and next_check_at = p_lease and current_report_id = p_baseline
  for update;
  if not found then return -1; end if;

  outcome := public.finish_wallet_monitor(p_monitor, p_baseline, p_lease, p_report, p_digest, p_changes);
  if outcome >= 0 then
    update public.wallet_monitors
    set check_lease_until = null, next_check_at = p_next
    where id = p_monitor;
  end if;
  return outcome;
end;
$$;

revoke all on function public.finish_wallet_monitor_scheduled(uuid, uuid, timestamptz, jsonb, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.finish_wallet_monitor_scheduled(uuid, uuid, timestamptz, jsonb, text, jsonb, timestamptz)
  to service_role;
