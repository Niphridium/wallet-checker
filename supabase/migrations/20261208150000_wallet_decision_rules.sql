create table public.wallet_rule_versions (
  id uuid primary key,
  owner_id uuid not null references auth.users on delete cascade,
  title text not null check (length(trim(title)) between 1 and 80),
  rules jsonb not null,
  created_at timestamptz not null default now(),
  unique (owner_id, title),
  unique (owner_id, id)
);

create table public.wallet_rule_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  version_id uuid not null,
  report_id uuid not null,
  reviewer_id uuid not null references auth.users on delete cascade,
  evidence jsonb not null,
  created_at timestamptz not null default now(),
  decision text check (decision in ('cleared', 'escalated')),
  decision_note text,
  decided_at timestamptz,
  foreign key (owner_id, version_id) references public.wallet_rule_versions (owner_id, id),
  unique (owner_id, version_id, report_id),
  check ((decision is null and decision_note is null and decided_at is null) or
    (decision is not null and decision_note is not null and length(trim(decision_note)) between 1 and 1000 and decided_at is not null))
);
create index wallet_rule_tasks_reviewer on public.wallet_rule_tasks(reviewer_id, created_at desc);
create index wallet_rule_tasks_owner on public.wallet_rule_tasks(owner_id, created_at desc);
alter table public.wallet_rule_versions enable row level security;
alter table public.wallet_rule_tasks enable row level security;

create view public.wallet_rule_inputs with (security_invoker = true) as
select id, owner_id, chain, address, generated_at,
  case when (report->>'verdict') is distinct from 'insufficient' and jsonb_typeof(report->'score') = 'number'
    then (report->>'score')::numeric end as score,
  case when jsonb_typeof(report->'flags') = 'array' then
    jsonb_array_length(jsonb_path_query_array(report->'flags', '$[*] ? (@.severity == "high")')) end as "highFlags",
  case when jsonb_typeof(report->'counterparties') = 'array' then jsonb_array_length(report->'counterparties') end as counterparties
from public.wallet_reports;

create function public.assign_wallet_rule_task(p_owner uuid, p_version uuid, p_report uuid, p_email text, p_evidence jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare reviewer uuid; task uuid;
begin
  if not exists (select 1 from public.wallet_reports where id=p_report and owner_id=p_owner) then return null; end if;
  if p_email is null then reviewer := p_owner;
  else select id into reviewer from auth.users where lower(email) = lower(p_email) and email_confirmed_at is not null;
  end if;
  if reviewer is null then return null; end if;
  insert into public.wallet_rule_tasks(owner_id, version_id, report_id, reviewer_id, evidence)
    values (p_owner, p_version, p_report, reviewer, p_evidence)
    on conflict (owner_id, version_id, report_id) do nothing;
  select id into task from public.wallet_rule_tasks
    where owner_id=p_owner and version_id=p_version and report_id=p_report and reviewer_id=reviewer;
  return task;
end $$;

revoke all on public.wallet_rule_inputs, public.wallet_rule_versions, public.wallet_rule_tasks from public, anon, authenticated;
grant select on public.wallet_rule_inputs to service_role;
grant select, insert on public.wallet_rule_versions to service_role;
grant select, insert, update on public.wallet_rule_tasks to service_role;
revoke all on function public.assign_wallet_rule_task(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.assign_wallet_rule_task(uuid,uuid,uuid,text,jsonb) to service_role;
