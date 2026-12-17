-- Wave C2 «Одни „Входящие“», migration 3 of 3: the removing one (01-core-cases.md, «Порядок миграций», step C2-5;
-- «Что удаляется»). After the PT checks of step C2-4 and a new backup (docs/RELEASE.ru.md, step 8). Rollback after
-- this step: forward or from a backup.
--
-- First the copy of 20261217070100 runs again: the previous release may have written new events after it (a rollback to
-- that release, security review of C2, M1; it can no longer link a case to an alert or change one, N1). Then every
-- event must be one signal or one journal row `legacy.alert`, and every status row one journal row
-- `legacy.alert_status`; otherwise WC409 stops the migration and nothing is removed.
-- Removed: the tables wallet_monitor_alert_history and wallet_monitor_events with their triggers
-- record_wallet_monitor_alert_status and wallet_monitor_event_mentions; the functions core_copy_legacy_alerts,
-- record_wallet_monitor_alert_status (SECURITY DEFINER), set_wallet_monitor_alert_status, open_wallet_monitor_case
-- (task_open_case replaces it) and finish_wallet_monitor (the only writer of events), and the 7-argument
-- finish_wallet_monitor_scheduled of the old release.
-- Rewritten without the events: list_monitored_wallets (its cases come from the tasks of the wallet and from the journal
-- rows of its events that are no signal) and search_wallet_workspace (an address finds the tasks whose signals name it,
-- instead of the alerts).
begin;

select public.core_copy_legacy_alerts();

do $$
declare
  events bigint;
  statuses bigint;
begin
  select count(*) into events from public.wallet_monitor_events e
    left join public.core_signals g on g.id = e.id and g.owner_id = e.owner_id
    left join (select distinct l.owner_id, l.object_id, l.detail::jsonb->>'alert' as alert
        from public.core_audit_log l where l.action = 'legacy.alert' and l.object_kind = 'monitor') j
      on j.owner_id = e.owner_id and j.object_id = e.monitor_id::text and j.alert = e.id::text
    where g.id is null and j.alert is null;
  select count(*) into statuses from public.wallet_monitor_alert_history h
    left join (select distinct l.owner_id, l.detail::jsonb->>'alert' as alert, (l.detail::jsonb->>'revision')::integer as revision
        from public.core_audit_log l where l.action = 'legacy.alert_status') j
      on j.owner_id = h.owner_id and j.alert = h.alert_id::text and j.revision = h.revision
    where j.alert is null;
  if events > 0 or statuses > 0 then
    raise exception using errcode = 'WC409', message = 'drop_alerts: ' || events || ' events and ' || statuses || ' status rows are not copied';
  end if;
end;
$$;

drop function public.core_copy_legacy_alerts();
drop trigger record_wallet_monitor_alert_status on public.wallet_monitor_events;
drop trigger wallet_monitor_event_mentions on public.wallet_monitor_events;
drop table public.wallet_monitor_alert_history;
drop table public.wallet_monitor_events;
drop function public.record_wallet_monitor_alert_status();
drop function public.set_wallet_monitor_alert_status(uuid, uuid, integer, text, text);
drop function public.open_wallet_monitor_case(uuid, uuid, jsonb);
drop function public.finish_wallet_monitor_scheduled(uuid, uuid, timestamptz, jsonb, text, jsonb, timestamptz);
drop function public.finish_wallet_monitor(uuid, uuid, timestamptz, jsonb, text, jsonb);

-- The address index kept a row per alert; the alerts are gone, their signals are found through subject_keys.
delete from public.wallet_address_mentions where source_type = 'alert';

create or replace function public.list_monitored_wallets(p_owner uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'chain', m.chain, 'address', m.address, 'active', m.active, 'label', m.label,
    'last_checked_at', m.last_checked_at, 'next_check_at', case when m.active then m.next_check_at end,
    'last_error', m.last_error, 'report_id', r.id, 'level', r.report->'level',
    'score', case when r.report->>'verdict' <> 'insufficient' then r.report->'score' end,
    'cases', (select coalesce(jsonb_agg(to_jsonb(linked) order by linked.title, linked.id), '[]'::jsonb)
      from (select c.id, c.title from public.wallet_cases c
        where c.owner_id = p_owner and c.id in (
          select t.case_id from public.core_tasks t
          where t.owner_id = p_owner and t.kind = 'triage'
            and t.origin_ref = 'wallet:' || case m.chain when 'bitcoin' then 'btc' else m.chain end || ':' || m.address
          union all
          select (l.detail::jsonb->>'case')::uuid from public.core_audit_log l
          where l.owner_id = p_owner and l.object_kind = 'monitor' and l.object_id = m.id::text and l.action = 'legacy.alert'
            and l.detail::jsonb ? 'case')) linked)
  ) order by m.created_at desc, m.id), '[]'::jsonb)
  from public.wallet_monitors m
  left join public.wallet_reports r on r.id = m.current_report_id and r.owner_id = p_owner
  where m.owner_id = p_owner and m.next_check_at <> 'infinity'::timestamptz;
$$;

create or replace function public.search_wallet_workspace(
  p_owner uuid, p_kind text, p_query text, p_chain text, p_offset integer
) returns table (
  kind text, id uuid, version integer, chain text, title text, subject text, observed_at timestamptz, deep_check_id text
)
language sql stable security invoker set search_path = '' as $$
  with mentions as (
    select m.source_type, m.source_id, m.version, m.chain, max(m.seen_at) as seen_at
    from public.wallet_address_mentions m
    where m.owner_id = p_owner and (
      (p_kind = 'address' and m.chain = p_chain and m.address = p_query)
      or (p_kind = 'transaction' and m.tx_id <> '' and m.tx_id = p_query)
    )
    group by m.source_type, m.source_id, m.version, m.chain
  ), case_hits as (
    select m.source_id as id, m.version, m.chain, m.seen_at, null::text as deep_check_id
    from mentions m where m.source_type = 'case'

    union all

    -- Include saved deep-check evidence even when BTC outputs were not attributed to a counterparty.
    select c.id, v.version, d->>'chain', v.created_at, d->>'id'
    from public.wallet_cases c
    join public.wallet_case_versions v on v.case_id = c.id and v.version = c.current_version
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v.document->'deepChecks') = 'array'
      then v.document->'deepChecks' else '[]'::jsonb end) d
    where p_kind = 'transaction' and c.owner_id = p_owner and d->>'chain' in ('tron','bitcoin')
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(d->'evidence') = 'array'
          then d->'evidence' else '[]'::jsonb end) e where lower(e->>'txId') = p_query
      )
  ), case_matches as (
    select distinct on (h.id, h.version, h.chain) h.id, h.version, h.chain, h.seen_at, h.deep_check_id
    from case_hits h order by h.id, h.version, h.chain, h.deep_check_id nulls last, h.seen_at desc
  ), results as (
    select 'case'::text as kind, c.id, c.current_version as version, null::text as chain,
      c.title, null::text as subject, c.updated_at as observed_at, null::text as deep_check_id,
      case when lower(c.title) = lower(p_query) or c.id::text = lower(p_query) then 0 else 1 end as priority
    from public.wallet_cases c
    where p_kind = 'case' and p_query <> '' and c.owner_id = p_owner
      and (strpos(lower(c.title), lower(p_query)) > 0 or c.id::text = lower(p_query))

    union all

    select 'case', c.id, h.version, h.chain, v.document->>'title', p_query, h.seen_at, h.deep_check_id, 1
    from case_matches h
    join public.wallet_cases c on c.id = h.id and c.owner_id = p_owner
    join public.wallet_case_versions v on v.case_id = c.id and v.version = h.version and v.version <= c.current_version

    union all

    select 'report', r.id, 0, r.chain, null, r.address, r.generated_at, null,
      case when p_kind = 'address' and r.address = p_query then 0 else 1 end
    from public.wallet_reports r
    where r.owner_id = p_owner and (
      (p_kind = 'address' and r.chain = p_chain and (r.address = p_query or exists (
        select 1 from mentions m where m.source_type = 'report' and m.source_id = r.id and m.chain = r.chain
      ))) or
      (p_kind = 'transaction' and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(r.report->'evidence') = 'array'
          then r.report->'evidence' else '[]'::jsonb end) e where lower(e->>'txId') = p_query
      ))
    )

    union all

    select 'transaction', t.id, 0, t.chain, null, t.tx_id, t.observed_at, null, 0
    from public.wallet_transaction_analyses t
    where t.owner_id = p_owner and (
      (p_kind = 'transaction' and t.tx_id = p_query) or
      (p_kind = 'address' and t.chain = p_chain and case t.chain
        when 'tron' then jsonb_path_exists(t.result, '$.transaction.transfers[*] ? (@.from == $address || @.to == $address)', jsonb_build_object('address', p_query), true)
        else jsonb_path_exists(t.result, '$.transaction.inputs[*] ? (@.address == $address)', jsonb_build_object('address', p_query), true)
          or jsonb_path_exists(t.result, '$.transaction.outputs[*] ? (@.address == $address)', jsonb_build_object('address', p_query), true)
      end)
    )

    union all

    -- A task whose signals name the address (subject keys of contract §6).
    select 'task', t.id, 0, p_chain, null, p_query, t.updated_at, null, 1
    from public.core_tasks t
    where p_kind = 'address' and t.owner_id = p_owner and exists (select 1 from public.core_signals g
      where g.owner_id = p_owner and g.task_id = t.id
        and g.subject_keys @> array['wallet:' || case p_chain when 'bitcoin' then 'btc' else p_chain end || ':' || p_query])

    union all

    select 'monitor', w.id, 0, w.chain, w.label, w.address, w.created_at, null, 1
    from public.wallet_monitors w
    where p_kind = 'address' and w.owner_id = p_owner and w.chain = p_chain and w.address = p_query
      and w.next_check_at <> 'infinity'::timestamptz

    union all

    select 'personal_list', a.id, 0, a.chain, a.label, a.address, a.updated_at, null, 1
    from public.wallet_personal_addresses a
    where p_kind = 'address' and a.owner_id = p_owner and a.chain = p_chain and a.address = p_query and a.active
  )
  select r.kind, r.id, r.version, r.chain, r.title, r.subject, r.observed_at, r.deep_check_id
  from results r
  order by r.priority, r.observed_at desc, r.kind, r.id, r.version desc, r.chain
  limit 21 offset greatest(p_offset, 0);
$$;

commit;
