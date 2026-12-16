-- Wave C2 «Одни „Входящие“», migration 2 of 3: the copying one (01-core-cases.md, «Порядок миграций», step C2-3).
-- Runs after the deploy of the new release. Every radar event and every change of its status is kept (security review
-- of C2, H1). The copy is one function: this migration runs it, and 20261217030200 runs it again for what the previous
-- release wrote in between (a rollback to it after this step, M1), checks that everything is copied, and only then
-- removes the old tables and the function.
--
-- 1. An event with a rise of risk (ADR-047, key `rise`) that has a public reason becomes a signal with the SAME id: saved
--    cases cite it as `monitorAlert.id`. Its body is the envelope of contract §6, built from the event and the report it
--    names, and passes the same check as emit_signal (core_signal_fault); a body that does not stops the copy. Personal
--    list reasons are left out (C-33).
-- 2. Every other event becomes one journal row `legacy.alert` on its monitor (actor system): an event without a rise
--    (production's first release writes none), a fall, new transfers, a methodology change, a rise of personal lists
--    only. The row keeps the alert id, the wallet, the time, the status, its revision, the close reason, the case, the
--    report and `changes` without the personal lists. When that does not fit the 8 KiB of a journal row (a long list of
--    new transfers), the row keeps the SHA-256 of those changes and their short form instead: the change of risk and of
--    methodology and the number of transfers. The address history shows these rows read-only, and a case that cites one
--    shows it (read_legacy_alerts, 20261217030000).
-- 3. Tasks (ADR-002): the new and in-progress signals of one wallet join one open task (in work if one of them was in
--    progress), at most 150 each. A closed event becomes a closed task with the code «не записан» (not_recorded). The
--    case of an event stays on its task: an open event whose case differs from the case of the wallet's open task gets
--    its own task, closed the same way, because a wallet has one open task (ADR-002, review L1); its case is not changed.
--    A case the previous release linked to an event after it was copied goes to the event's task if that has none.
-- 4. Every row of wallet_monitor_alert_history becomes one journal row `legacy.alert_status` (actor system, «человек не
--    записан», the reason as it was): on the task of its signal, or on the monitor when the event is no signal. A status
--    changed after the copy is such a row too; the task keeps its state.
-- 5. The copy takes emit_signal's lock of each owner (`core_signal:<owner>:monitor`), so a radar run waits (review L5).
-- 6. The numbers are reconciled at the end: every event is one signal or one `legacy.alert` row, every event with a case
--    has it on its task or its row, every status row is one `legacy.alert_status` row, every task counts the signals it
--    holds, and what this run copied sits in the task of its event. Any difference stops the migration (WC409) and
--    nothing is kept.
-- Only the owner of the tables (the migration) runs the function; no other role may call it.
begin;

create function public.core_copy_legacy_alerts() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o record;
  s record;
  h record;
  current_task public.core_tasks%rowtype;
  current_group text := '';
  target_task uuid;
  fault text;
  kept jsonb;
  detail jsonb;
  ranks jsonb := '{"low": 1, "medium": 2, "high": 3}';
  stamp text := 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
  copied uuid[] := '{}';
  journaled integer := 0;
  history_rows integer := 0;
  linked integer := 0;
  broken bigint;
begin
  -- 5. Owner by owner, in one order, as emit_signal takes them for the radar.
  for o in select distinct e.owner_id from public.wallet_monitor_events e order by e.owner_id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core_signal:' || o.owner_id::text || ':monitor', 0));
  end loop;

  -- 1–3. The events that are neither a signal nor a journal row yet. The kinds of reasons in the order of strength: the
  -- first names the rule, the others are its co-rules.
  for s in
    with pending as (
      select e.id, e.owner_id, e.monitor_id, e.created_at, e.status, e.status_revision, e.close_reason, e.case_id, e.report_id,
        e.changes, 'wallet:' || case m.chain when 'bitcoin' then 'btc' else m.chain end || ':' || m.address as group_key,
        r.id as report_row, coalesce(r.stored_sha256, public.core_sha256(r.report::text)) as report_sha256,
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
      left join (select distinct l.owner_id, l.detail::jsonb->>'alert' as alert from public.core_audit_log l where l.action = 'legacy.alert') j
        on j.owner_id = e.owner_id and j.alert = e.id::text
      where j.alert is null and not exists (select 1 from public.core_signals g where g.id = e.id)
    )
    select p.*, b.severity, case when p.reasons is not null then pg_catalog.jsonb_build_object('v', 1, 'source', 'monitor',
        'sourceRef', pg_catalog.jsonb_build_object('kind', 'report', 'id', p.report_row, 'sha256', p.report_sha256),
        'kind', case when 'list' = any(b.kinds) then 'wallet.listed' else 'wallet.risk_changed' end,
        'rule', pg_catalog.jsonb_build_object('code', 'monitor.' || b.kinds[1], 'version', 1),
        'coRules', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('code', 'monitor.' || u.k, 'version', 1) order by u.n)
          from pg_catalog.unnest(b.kinds[2:]) with ordinality u(k, n)), '[]'::jsonb),
        'severity', b.severity, 'dataKind', 'public', 'subjects', pg_catalog.jsonb_build_array(p.group_key), 'occurredAt', null,
        'detectedAt', pg_catalog.to_char(p.created_at at time zone 'UTC', stamp),
        'coverage', pg_catalog.jsonb_build_object('state', 'complete', 'notes', pg_catalog.jsonb_build_array('legacy.alert')),
        'dedupeKey', 'legacy:alert:' || p.id, 'groupKey', p.group_key,
        'facts', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('level', p.level, 'score', p.score, 'reasons', p.reasons))) end as body
    from pending p
    cross join lateral (select array(select u.k from pg_catalog.unnest(array['list', 'flag', 'level', 'score']) with ordinality u(k, n)
        where exists (select 1 from pg_catalog.jsonb_array_elements(p.reasons) r where r->>'kind' = u.k) order by u.n) as kinds) k0
    cross join lateral (select k0.kinds, case when 'list' = any(k0.kinds) then 'high'
        when 'flag' = any(k0.kinds) or 'level' = any(k0.kinds) then 'medium' else 'low' end as severity) b
    order by p.owner_id, p.group_key, p.created_at, p.id
  loop
    if s.body is null then
      -- 2. No signal: one journal row keeps the event. Personal lists stay out (C-33), and so does a rise of them only.
      kept := case when pg_catalog.jsonb_typeof(s.changes) = 'object' then s.changes - 'personalLists' - 'rise' else s.changes end;
      detail := pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('alert', s.id, 'wallet', s.group_key,
          'createdAt', pg_catalog.to_char(s.created_at at time zone 'UTC', stamp), 'status', s.status, 'revision', s.status_revision,
          'closeReason', s.close_reason, 'case', s.case_id, 'report', s.report_id))
        || pg_catalog.jsonb_build_object('changes', kept);
      if pg_catalog.octet_length(detail::text) > 8192 then
        detail := (detail - 'changes') || pg_catalog.jsonb_build_object('changesSha256', public.core_sha256(kept::text),
          'changesShort', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('risk', kept->'risk', 'methodology', kept->'methodology',
            'transactions', case when pg_catalog.jsonb_typeof(kept->'transactions') = 'array' then pg_catalog.jsonb_array_length(kept->'transactions') end)));
        if pg_catalog.octet_length(detail::text) > 8192 then detail := detail - 'changesShort'; end if;
      end if;
      perform public.core_audit(s.owner_id, 'system', 'legacy.alert', 'monitor', s.monitor_id::text, detail);
      journaled := journaled + 1;
      continue;
    end if;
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
    if s.status = 'closed' or (s.case_id is not null and current_task.case_id is not null and current_task.case_id <> s.case_id) then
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
      -- A task the owner may have open in another tab changes: its revision moves on (core test 18).
      update public.core_tasks set signal_count = signal_count + 1,
          max_severity = case when (ranks->>s.severity)::int > (ranks->>coalesce(max_severity, 'low'))::int then s.severity else max_severity end,
          state = case when s.status = 'in_progress' then 'in_work' else state end,
          case_id = coalesce(case_id, s.case_id), rev = rev + 1, updated_at = now()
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
    copied := copied || s.id;
  end loop;

  -- 3. A case the previous release linked to an already copied event (it links a case once): its task takes it when it
  -- has none, and goes to work if it was open. Anything else is stopped by the reconciliation below.
  for h in select distinct t.id, e.case_id from public.wallet_monitor_events e
      join public.core_signals g on g.id = e.id and g.owner_id = e.owner_id
      join public.core_tasks t on t.id = g.task_id and t.owner_id = e.owner_id
      where e.case_id is not null and t.case_id is null
      order by t.id loop
    update public.core_tasks set case_id = h.case_id, state = case when state = 'open' then 'in_work' else state end, rev = rev + 1,
        updated_at = now()
      where id = h.id and case_id is null;
    if found then linked := linked + 1; end if;
  end loop;

  -- 4. Status history: one journal row each, in the order of the old revisions.
  for h in select h0.*, e.monitor_id, g.task_id as signal_task from public.wallet_monitor_alert_history h0
      join public.wallet_monitor_events e on e.id = h0.alert_id and e.owner_id = h0.owner_id
      left join public.core_signals g on g.id = h0.alert_id and g.owner_id = h0.owner_id
      left join (select distinct l.owner_id, l.detail::jsonb->>'alert' as alert, (l.detail::jsonb->>'revision')::integer as revision
          from public.core_audit_log l where l.action = 'legacy.alert_status') j
        on j.owner_id = h0.owner_id and j.alert = h0.alert_id::text and j.revision = h0.revision
      where j.alert is null
      order by h0.owner_id, h0.changed_at, h0.alert_id, h0.revision loop
    perform public.core_audit(h.owner_id, 'system', 'legacy.alert_status',
      case when h.signal_task is not null then 'task' else 'monitor' end, coalesce(h.signal_task, h.monitor_id)::text,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('alert', h.alert_id, 'revision', h.revision, 'from', h.previous_status,
        'to', h.status, 'reason', h.reason, 'changedAt', pg_catalog.to_char(h.changed_at at time zone 'UTC', stamp),
        'person', 'not_recorded')));
    history_rows := history_rows + 1;
  end loop;

  -- 6. Reconciliation (core test 19). Every event: one signal with its id in a task of its owner and wallet, or one
  -- journal row on its monitor; never both, never two. Its case is on that task or in that row.
  select count(*) into broken
  from public.wallet_monitor_events e
  join public.wallet_monitors m on m.id = e.monitor_id
  left join public.core_signals g on g.id = e.id and g.owner_id = e.owner_id and g.dedupe_key = 'legacy:alert:' || e.id::text
  left join public.core_tasks t on t.id = g.task_id and t.owner_id = e.owner_id and t.kind = 'triage' and t.origin_ref = g.group_key
    and g.group_key = 'wallet:' || case m.chain when 'bitcoin' then 'btc' else m.chain end || ':' || m.address
  left join (select l.owner_id, l.object_id, l.detail::jsonb->>'alert' as alert, count(*) as n,
        pg_catalog.min(l.detail::jsonb->>'case') as linked_case
      from public.core_audit_log l where l.action = 'legacy.alert' and l.object_kind = 'monitor' group by 1, 2, 3) j
    on j.owner_id = e.owner_id and j.object_id = e.monitor_id::text and j.alert = e.id::text
  where (t.id is not null)::integer + coalesce(j.n, 0) <> 1
    or (t.id is not null and e.case_id is not null and t.case_id is distinct from e.case_id)
    or (j.n is not null and e.case_id is not null and j.linked_case is distinct from e.case_id::text);
  if broken > 0 then
    raise exception using errcode = 'WC409', message = 'copy_alerts: ' || broken || ' events are not one signal or one journal row with their case';
  end if;
  -- What this run copied: a closed event is in a closed task, an in-progress one in a task in work, and an open one is in
  -- a closed task only when that task holds its own case.
  select count(*) into broken from pg_catalog.unnest(copied) c(id)
    join public.wallet_monitor_events e on e.id = c.id
    join public.core_signals g on g.id = e.id
    join public.core_tasks t on t.id = g.task_id
    where (e.status = 'closed' and t.state <> 'done')
      or (e.status = 'in_progress' and t.state not in ('in_work', 'done'))
      or (e.status <> 'closed' and t.state = 'done' and e.case_id is null);
  if broken > 0 then
    raise exception using errcode = 'WC409', message = 'copy_alerts: ' || broken || ' signals are not in the state of their event';
  end if;
  -- Every status row is one journal row.
  select count(*) into broken from public.wallet_monitor_alert_history a
    left join (select l.owner_id, l.detail::jsonb->>'alert' as alert, (l.detail::jsonb->>'revision')::integer as revision, count(*) as n
        from public.core_audit_log l where l.action = 'legacy.alert_status' group by 1, 2, 3) j
      on j.owner_id = a.owner_id and j.alert = a.alert_id::text and j.revision = a.revision
    where coalesce(j.n, 0) <> 1;
  if broken > 0 then
    raise exception using errcode = 'WC409', message = 'copy_alerts: ' || broken || ' status rows are not one journal row';
  end if;
  select count(*) into broken from public.core_tasks t
    left join (select g.task_id, count(*) as n from public.core_signals g group by g.task_id) c on c.task_id = t.id
    where t.kind = 'triage' and t.signal_count <> coalesce(c.n, 0);
  if broken > 0 then
    raise exception using errcode = 'WC409', message = 'copy_alerts: a task counts other signals than it holds';
  end if;
  return pg_catalog.jsonb_build_object('signals', pg_catalog.cardinality(copied), 'journal', journaled, 'linked', linked,
    'history', history_rows);
end;
$$;
revoke all on function public.core_copy_legacy_alerts() from public, anon, authenticated, service_role;

select public.core_copy_legacy_alerts();

commit;
