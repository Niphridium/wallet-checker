-- Wave R2 «Экран радара»: the button «Просмотрено» of the radar's tab «Сигналы» (05-app.md §е, coverage NX-22, simplification
-- У2 of plan.md: one list of tasks, one button, one code). It closes a task of radar signals below high through the same
-- task_transition and the same journal row `task.close`, with the code `reviewed` and no reason: the owner has looked at the
-- signals and gives no verdict. A task that holds a high signal (a sanctions or frozen-list match, or any other high one)
-- never takes it. Any other close still needs a decision code and a reason of 20 to 2,000 characters, and a suspicion a case.
-- An adding migration, applied before the deploy: after the adding migrations of C2 and D1a and before the copying and
-- removing ones, whose names sort after it (20261217070000…070300; docs/RELEASE.ru.md). It changes no table but
-- core_tasks and no function but task_transition. The code list below is the full list of 20261217030000 plus `reviewed`.
begin;

alter table public.core_tasks drop constraint core_tasks_disposition_check;
alter table public.core_tasks add constraint core_tasks_disposition_check check (disposition in ('explained', 'accepted_practice',
  'false_positive_logic', 'false_positive_data', 'insufficient_data', 'not_recorded', 'acknowledged', 'reviewed'));
-- Only a task of radar signals below high is closed as «Просмотрено».
alter table public.core_tasks add constraint core_tasks_reviewed_radar
  check (disposition is distinct from 'reviewed' or (kind = 'triage' and source = 'monitor' and max_severity is distinct from 'high'));

-- As in 20261217030000_core_signals_tasks.sql, with the close `reviewed`: no reason, only on a task of radar signals below high,
-- and its journal row names the code without a reason or a version of the code list (it is no decision).
create or replace function public.task_transition(p_owner uuid, p_task uuid, p_rev integer, p_action text, p_detail jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  prior public.core_tasks%rowtype;
  reason text := pg_catalog.btrim(coalesce(p_detail->>'reason', ''));
  code text := p_detail->>'disposition';
  reviewed boolean := coalesce(p_action = 'close' and p_detail->>'disposition' = 'reviewed', false);
  next_state text;
  next_priority text;
  next_due timestamptz;
begin
  if p_action is null or p_action not in ('start', 'release', 'close', 'reopen', 'priority', 'due', 'acknowledge') then
    return 'invalid_action';
  end if;
  select * into prior from public.core_tasks where id = p_task and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;
  if p_rev is distinct from prior.rev then return 'conflict'; end if;
  if (p_action = 'start' and (prior.state <> 'open' or prior.kind = 'notice'))
    or (p_action = 'release' and prior.state <> 'in_work')
    or (p_action = 'close' and (prior.state = 'done' or prior.kind = 'notice'))
    or (p_action = 'reopen' and (prior.state <> 'done' or prior.kind = 'notice'))
    or (p_action in ('priority', 'due') and prior.state = 'done')
    or (p_action = 'acknowledge' and (prior.kind <> 'notice' or prior.state = 'done')) then
    return 'invalid_transition';
  end if;
  if reviewed then
    -- A high signal (a list match or any other high one) needs a decision code and a reason, never a one-click close.
    if prior.kind <> 'triage' or prior.source is distinct from 'monitor' or prior.max_severity is not distinct from 'high' then
      return 'invalid_disposition';
    end if;
    if reason <> '' then return 'invalid_reason'; end if;
  elsif p_action in ('close', 'reopen') and (pg_catalog.char_length(reason) not between 20 and 2000 or pg_catalog.octet_length(reason) > 6000) then
    return 'invalid_reason';
  end if;
  if p_action = 'close' and not reviewed then
    if code in ('suspicion', 'other_unfair_practice') then return 'needs_case'; end if;
    if code is null or code not in ('explained', 'accepted_practice', 'false_positive_logic', 'false_positive_data', 'insufficient_data') then
      return 'invalid_disposition';
    end if;
  end if;
  -- A reopened group task must not stand next to another open task of the same group.
  if p_action = 'reopen' and prior.kind = 'triage' and prior.signal_count < 150 and exists (select 1 from public.core_tasks
      where owner_id = p_owner and kind = 'triage' and origin_ref = prior.origin_ref and state <> 'done' and signal_count < 150) then
    return 'group_open';
  end if;
  if p_action = 'priority' then
    next_priority := p_detail->>'priority';
    if next_priority is null or next_priority not in ('low', 'normal', 'high') then return 'invalid_priority'; end if;
  end if;
  if p_action = 'due' then
    if coalesce(p_detail->>'dueAt', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$' then return 'invalid_due'; end if;
    begin
      next_due := (p_detail->>'dueAt')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then
      return 'invalid_due';
    end;
    if next_due <= now() or next_due > now() + interval '366 days' then return 'invalid_due'; end if;
  end if;
  next_state := case p_action when 'start' then 'in_work' when 'release' then 'open' when 'close' then 'done'
    when 'acknowledge' then 'done' when 'reopen' then 'in_work' else prior.state end;
  update public.core_tasks set
    state = next_state,
    disposition = case p_action when 'close' then code when 'acknowledge' then 'acknowledged' when 'reopen' then null else disposition end,
    priority = coalesce(next_priority, priority),
    due_at = case when p_action = 'due' then next_due
      when p_action = 'reopen' then now() + case prior.priority when 'high' then interval '1 day' when 'normal' then interval '7 days' else interval '20 days' end
      else due_at end,
    rev = rev + 1, updated_at = now()
  where id = p_task and owner_id = p_owner;
  perform public.core_audit(p_owner, 'owner', 'task.' || p_action, 'task', p_task::text, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'rev', prior.rev + 1,
    'from', case when next_state <> prior.state then prior.state end,
    'to', case when next_state <> prior.state then next_state end,
    'disposition', case p_action when 'close' then code when 'acknowledge' then 'acknowledged' end,
    'previousDisposition', case when p_action = 'reopen' then prior.disposition end,
    'codes', case when p_action = 'close' and not reviewed then 2 end,
    'reason', case when p_action in ('close', 'reopen') and not reviewed then reason end,
    'priority', next_priority,
    'dueAt', case when p_action = 'due' then pg_catalog.to_char(next_due at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end)));
  return 'saved';
end;
$$;

revoke all on function public.task_transition(uuid, uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.task_transition(uuid, uuid, integer, text, jsonb) to service_role;

commit;
