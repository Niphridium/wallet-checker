-- Wave C2 «Одни „Входящие“», migration 2 of 3: the copying one (01-core-cases.md, «Порядок миграций», step C2-3).
-- Runs after the deploy of the new release, so the old release writes no more events.
--
-- 1. A radar event with a rise of risk (ADR-047, key `rise`) becomes a signal with the SAME id: saved cases cite it as
--    `monitorAlert.id`. Its body is the envelope of contract §6, built from the event and the report it names, and
--    passes the same check as emit_signal (core_signal_fault). Personal list reasons are left out (C-33); an event whose
--    only reason was a personal list, and an event without a rise, is no signal and stays in the address history.
-- 2. Tasks (ADR-002): the new and in-progress signals of one wallet join one open task (in work if one of them was in
--    progress), at most 150 each; a closed event becomes a closed task with the code «не записан» (not_recorded). The
--    case of an event stays linked to its task.
-- 3. Every row of wallet_monitor_alert_history becomes one journal row `legacy.alert_status` (actor system, «человек не
--    записан», the reason as it was): on the task of its signal, or on the monitor when the event is no signal.
-- 4. The numbers are reconciled at the end; any difference stops the migration and nothing is kept.
begin;

create temporary table legacy_alerts on commit drop as
select e.id, e.owner_id, e.monitor_id, e.created_at, e.status, e.case_id, m.chain, m.address,
  'wallet:' || case m.chain when 'bitcoin' then 'btc' else m.chain end || ':' || m.address as group_key,
  r.id as report_id, coalesce(r.stored_sha256, public.core_sha256(r.report::text)) as report_sha256,
  r.report->>'level' as level, case when r.report->>'verdict' <> 'insufficient' then r.report->'score' end as score,
  (select pg_catalog.jsonb_agg(case x.value->>'kind'
      when 'list' then pg_catalog.jsonb_build_object('kind', 'list', 'code', x.value->'code')
      when 'flag' then pg_catalog.jsonb_build_object('kind', 'flag', 'code', x.value->'code')
      when 'level' then pg_catalog.jsonb_build_object('kind', 'level', 'before', x.value->'before', 'after', x.value->'after')
      else pg_catalog.jsonb_build_object('kind', 'score', 'reference', x.value->'reference', 'score', x.value->'score') end
      order by x.ord)
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(e.changes->'rise') = 'array' then e.changes->'rise' else '[]'::jsonb end)
      with ordinality x(value, ord)
    where x.value->>'kind' in ('list', 'flag', 'level', 'score')) as reasons
from public.wallet_monitor_events e
join public.wallet_monitors m on m.id = e.monitor_id and m.owner_id = e.owner_id
left join public.wallet_reports r on r.id = e.report_id and r.owner_id = e.owner_id
where e.changes->'rise' is not null;

-- The kinds of reasons in the order of strength: the first names the rule, the others are its co-rules.
create temporary table legacy_signals on commit drop as
select a.*, b.kinds, b.severity,
  pg_catalog.jsonb_build_object('v', 1, 'source', 'monitor',
    'sourceRef', pg_catalog.jsonb_build_object('kind', 'report', 'id', a.report_id, 'sha256', a.report_sha256),
    'kind', case when 'list' = any(b.kinds) then 'wallet.listed' else 'wallet.risk_changed' end,
    'rule', pg_catalog.jsonb_build_object('code', 'monitor.' || b.kinds[1], 'version', 1),
    'coRules', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('code', 'monitor.' || k, 'version', 1) order by o)
      from pg_catalog.unnest(b.kinds[2:]) with ordinality u(k, o)), '[]'::jsonb),
    'severity', b.severity, 'dataKind', 'public', 'subjects', pg_catalog.jsonb_build_array(a.group_key), 'occurredAt', null,
    'detectedAt', pg_catalog.to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'coverage', pg_catalog.jsonb_build_object('state', 'complete', 'notes', pg_catalog.jsonb_build_array('legacy.alert')),
    'dedupeKey', 'legacy:alert:' || a.id, 'groupKey', a.group_key,
    'facts', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('level', a.level, 'score', a.score, 'reasons', a.reasons))) as body
from legacy_alerts a
cross join lateral (select array(select k from pg_catalog.unnest(array['list', 'flag', 'level', 'score']) with ordinality s(k, o)
    where exists (select 1 from pg_catalog.jsonb_array_elements(a.reasons) r where r->>'kind' = s.k) order by s.o) as kinds) k0
cross join lateral (select k0.kinds,
    case when 'list' = any(k0.kinds) then 'high' when 'flag' = any(k0.kinds) or 'level' = any(k0.kinds) then 'medium' else 'low' end as severity) b
where a.reasons is not null;

do $$
declare
  s record;
  current_task public.core_tasks%rowtype;
  current_group text := '';
  target_task uuid;
  h record;
  fault text;
  ranks jsonb := '{"low": 1, "medium": 2, "high": 3}';
  expected bigint;
  found_count bigint;
begin
  for s in select * from legacy_signals order by owner_id, group_key, created_at, id loop
    fault := public.core_signal_fault(s.body);
    if fault is not null then
      raise exception using errcode = '22023', message = 'copy_alerts: event ' || s.id || ' does not make a signal: ' || fault;
    end if;
    if s.owner_id::text || s.group_key <> current_group then
      current_group := s.owner_id::text || s.group_key;
      -- A task that the new release opened for this wallet since the deploy takes the old open signals too.
      select * into current_task from public.core_tasks where owner_id = s.owner_id and kind = 'triage' and origin_ref = s.group_key
        and state <> 'done' and signal_count < 150;
    end if;
    if s.status = 'closed' then
      insert into public.core_tasks (owner_id, kind, source, origin_ref, title, state, priority, case_id, disposition, repeat,
          signal_count, max_severity, opened_severity, created_at, updated_at)
        values (s.owner_id, 'triage', 'monitor', s.group_key, public.core_task_title(s.body->>'kind', s.group_key), 'done',
          case s.severity when 'high' then 'high' when 'medium' then 'normal' else 'low' end, s.case_id, 'not_recorded', false,
          1, s.severity, s.severity, s.created_at, now())
        returning id into target_task;
    else
      if current_task.id is null or current_task.signal_count >= 150 then
        insert into public.core_tasks (owner_id, kind, source, origin_ref, title, priority, due_at, signal_count, max_severity,
            opened_severity, created_at)
          values (s.owner_id, 'triage', 'monitor', s.group_key, public.core_task_title(s.body->>'kind', s.group_key), 'low', now() + interval '20 days',
            0, s.severity, s.severity, s.created_at)
          returning * into current_task;
      end if;
      update public.core_tasks set signal_count = signal_count + 1,
          max_severity = case when (ranks->>s.severity)::int > (ranks->>coalesce(max_severity, 'low'))::int then s.severity else max_severity end,
          state = case when s.status = 'in_progress' then 'in_work' else state end,
          case_id = coalesce(s.case_id, case_id), updated_at = now()
        where id = current_task.id returning * into current_task;
      -- The priority and deadline follow the strongest signal, as emit_signal sets them.
      update public.core_tasks set priority = case max_severity when 'high' then 'high' when 'medium' then 'normal' else 'low' end,
          due_at = least(due_at, now() + case max_severity when 'high' then interval '1 day' when 'medium' then interval '7 days' else interval '20 days' end)
        where id = current_task.id returning * into current_task;
      target_task := current_task.id;
    end if;
    insert into public.core_signals (id, owner_id, received_at, body, sha256, source, kind, severity, data_kind, rule_code, dedupe_key,
        group_key, subject_keys, detected_at, task_id)
      values (s.id, s.owner_id, s.created_at, s.body::text, public.core_sha256(s.body::text), 'monitor', s.body->>'kind', s.severity,
        'public', s.body->'rule'->>'code', s.body->>'dedupeKey', s.group_key, array[s.group_key], s.created_at, target_task);
  end loop;

  -- Status history: one journal row each, in the order of the old revisions.
  for h in select h0.*, e.monitor_id, g.task_id as signal_task from public.wallet_monitor_alert_history h0
      join public.wallet_monitor_events e on e.id = h0.alert_id and e.owner_id = h0.owner_id
      left join public.core_signals g on g.id = h0.alert_id and g.owner_id = h0.owner_id
      order by h0.owner_id, h0.changed_at, h0.alert_id, h0.revision loop
    perform public.core_audit(h.owner_id, 'system', 'legacy.alert_status',
      case when h.signal_task is not null then 'task' else 'monitor' end, coalesce(h.signal_task, h.monitor_id)::text,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('alert', h.alert_id, 'revision', h.revision, 'from', h.previous_status,
        'to', h.status, 'reason', h.reason, 'changedAt', pg_catalog.to_char(h.changed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'person', 'not_recorded')));
  end loop;

  -- Reconciliation (core test 19): every event with a rise that is not only a personal list is a signal with its id, in a
  -- task of its owner and wallet; every closed one is a closed task; every history row is one journal row.
  select count(*) into expected from public.wallet_monitor_events e
    where e.changes->'rise' is not null and exists (select 1 from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(e.changes->'rise') = 'array' then e.changes->'rise' else '[]'::jsonb end) x
      where x->>'kind' in ('list', 'flag', 'level', 'score'));
  select count(*) into found_count from public.core_signals g
    join public.wallet_monitor_events e on e.id = g.id and e.owner_id = g.owner_id
    join public.core_tasks t on t.id = g.task_id and t.owner_id = g.owner_id and t.origin_ref = g.group_key
    where g.dedupe_key = 'legacy:alert:' || g.id
      and (e.status = 'closed') = (t.state = 'done') and (e.case_id is null or t.case_id is not null);
  if expected <> found_count then
    raise exception using errcode = 'WC409', message = 'copy_alerts: ' || expected || ' events with a rise, ' || found_count || ' signals';
  end if;
  select count(*) into expected from public.wallet_monitor_alert_history;
  select count(*) into found_count from public.core_audit_log where action = 'legacy.alert_status';
  if expected <> found_count then
    raise exception using errcode = 'WC409', message = 'copy_alerts: ' || expected || ' status rows, ' || found_count || ' journal rows';
  end if;
  if exists (select 1 from public.core_tasks t where t.kind = 'triage'
      and t.signal_count <> (select count(*) from public.core_signals g where g.task_id = t.id)) then
    raise exception using errcode = 'WC409', message = 'copy_alerts: a task counts other signals than it holds';
  end if;
end;
$$;

commit;
