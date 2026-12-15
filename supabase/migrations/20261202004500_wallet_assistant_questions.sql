create table public.wallet_assistant_questions (
  seq bigint generated always as identity primary key,
  case_id uuid not null,
  version integer not null,
  request_id uuid not null,
  question jsonb not null check (jsonb_typeof(question) = 'object' and octet_length(question::text) <= 2048),
  asked_at timestamptz not null default now(),
  foreign key (case_id, version) references public.wallet_case_versions(case_id, version) on delete cascade,
  unique (case_id, version, request_id)
);
create index wallet_assistant_questions_history on public.wallet_assistant_questions(case_id, version, seq desc);
alter table public.wallet_assistant_questions enable row level security;
revoke all on public.wallet_assistant_questions from public, anon, authenticated, service_role;
grant select, insert on public.wallet_assistant_questions to service_role;
grant usage on sequence public.wallet_assistant_questions_seq_seq to service_role;

create function public.record_wallet_assistant_question(p_owner uuid, p_case uuid, p_version integer, p_request uuid, p_question jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (
    select from public.wallet_cases c join public.wallet_case_versions v on v.case_id = c.id
    where c.id = p_case and c.owner_id = p_owner and v.version = p_version
  ) then return 'not_found'; end if;

  insert into public.wallet_assistant_questions(case_id, version, request_id, question)
    values (p_case, p_version, p_request, p_question)
    on conflict (case_id, version, request_id) do nothing;
  if found or exists (
    select from public.wallet_assistant_questions
    where case_id = p_case and version = p_version and request_id = p_request and question = p_question
  ) then return 'saved'; end if;
  return 'conflict';
end;
$$;

create function public.list_wallet_assistant_questions(p_owner uuid, p_case uuid, p_version integer, p_before bigint)
returns table(seq text, asked_at timestamptz, question jsonb)
language sql stable security invoker set search_path = '' as $$
  select q.seq::text, q.asked_at, q.question from public.wallet_assistant_questions q
  join public.wallet_cases c on c.id = q.case_id and c.owner_id = p_owner
  where q.case_id = p_case and q.version = p_version and (p_before is null or q.seq < p_before)
  order by q.seq desc limit 21
$$;
revoke all on function public.record_wallet_assistant_question(uuid,uuid,integer,uuid,jsonb),
  public.list_wallet_assistant_questions(uuid,uuid,integer,bigint) from public, anon, authenticated;
grant execute on function public.record_wallet_assistant_question(uuid,uuid,integer,uuid,jsonb),
  public.list_wallet_assistant_questions(uuid,uuid,integer,bigint) to service_role;
