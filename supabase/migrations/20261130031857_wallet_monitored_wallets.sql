alter table public.wallet_monitors
  add column label text check (label is null or char_length(btrim(label)) between 1 and 60);

-- A paused monitor keeps its schedule. An archived monitor is inactive and has no next check.
-- The existing timestamptz infinity value marks archival without deleting rows referenced by alerts.
create or replace function public.enforce_wallet_monitor_limit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.active and (tg_op = 'INSERT' or not old.active or old.owner_id <> new.owner_id) then
    perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text, 0));
    if (select count(*) from public.wallet_monitors where owner_id = new.owner_id and active and id <> new.id) >= 5 then
      raise exception using errcode = '23514', message = 'Maximum 5 active monitors per user';
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger wallet_monitor_limit before insert or update on public.wallet_monitors
  for each row execute function public.enforce_wallet_monitor_limit();

create index wallet_monitor_events_by_monitor on public.wallet_monitor_events (monitor_id, created_at desc, id desc);

create function public.start_wallet_monitor(p_owner uuid, p_report jsonb, p_digest text, p_label text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  m public.wallet_monitors%rowtype;
  saved_id uuid;
begin
  if p_report->'complete' is distinct from 'true'::jsonb then
    raise exception 'Incomplete monitoring baseline';
  end if;
  insert into public.wallet_monitors(owner_id, chain, address, active)
  values (p_owner, p_report->>'chain', p_report->>'address', false)
  on conflict (owner_id, chain, address) do nothing;

  select * into strict m from public.wallet_monitors
  where owner_id = p_owner and chain = p_report->>'chain' and address = p_report->>'address' for update;
  if m.active and m.current_report_id is not null then return m.current_report_id; end if;

  update public.wallet_monitors
  set active = true, label = coalesce(p_label, m.label), next_check_at = now() + interval '1 day', last_error = null
  where id = m.id;
  if (select count(*) from public.wallet_reports where owner_id = p_owner) >= 1000 then
    raise exception 'Report limit reached';
  end if;
  insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at)
  values (p_owner, m.chain, m.address, p_report, p_digest, (p_report->>'generatedAt')::timestamptz)
  returning id into saved_id;
  update public.wallet_monitors
  set current_report_id = saved_id, last_checked_at = (p_report->>'generatedAt')::timestamptz
  where id = m.id;
  return saved_id;
end;
$$;

create function public.list_monitored_wallets(p_owner uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'chain', m.chain, 'address', m.address, 'active', m.active, 'label', m.label,
    'last_checked_at', m.last_checked_at, 'next_check_at', case when m.active then m.next_check_at end,
    'last_error', m.last_error, 'report_id', r.id, 'level', r.report->'level',
    'score', case when r.report->>'verdict' <> 'insufficient' then r.report->'score' end,
    'new_alerts', (select count(*) from public.wallet_monitor_events e where e.owner_id=p_owner and e.monitor_id=m.id and e.status='new'),
    'latest_alert', (select jsonb_build_object('id', e.id, 'status', e.status, 'created_at', e.created_at)
      from public.wallet_monitor_events e where e.owner_id=p_owner and e.monitor_id=m.id
      order by e.created_at desc, e.id desc limit 1),
    'cases', (select coalesce(jsonb_agg(to_jsonb(linked) order by linked.title, linked.id), '[]'::jsonb)
      from (select distinct c.id, c.title from public.wallet_monitor_events e
        join public.wallet_cases c on c.id=e.case_id and c.owner_id=p_owner
        where e.owner_id=p_owner and e.monitor_id=m.id) linked)
  ) order by m.created_at desc, m.id), '[]'::jsonb)
  from public.wallet_monitors m
  left join public.wallet_reports r on r.id=m.current_report_id and r.owner_id=p_owner
  where m.owner_id=p_owner and m.next_check_at <> 'infinity'::timestamptz;
$$;

revoke all on function public.start_wallet_monitor(uuid, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.list_monitored_wallets(uuid) from public, anon, authenticated;
grant execute on function public.start_wallet_monitor(uuid, jsonb, text, text) to service_role;
grant execute on function public.list_monitored_wallets(uuid) to service_role;
