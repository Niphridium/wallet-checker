create table public.wallet_assistant_threads (
  case_id uuid not null,
  version integer not null,
  id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  revision integer not null default 1,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (case_id, version, id),
  foreign key (case_id, version) references public.wallet_case_versions(case_id, version) on delete cascade
);
alter table public.wallet_assistant_threads enable row level security;
revoke all on public.wallet_assistant_threads from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_assistant_threads to service_role;

-- NULL is the existing conversation for this version, including records from older clients.
alter table public.wallet_assistant_questions add column thread_id uuid,
  add foreign key (case_id, version, thread_id) references public.wallet_assistant_threads(case_id, version, id);
create index wallet_assistant_questions_thread_page on public.wallet_assistant_questions(case_id,version,thread_id,seq desc);

create function public.list_wallet_assistant_threads(p_owner uuid, p_case uuid, p_version integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'archived',t.archived,'revision',t.revision)
    order by t.created_at desc,t.id), '[]'::jsonb)
  from public.wallet_assistant_threads t join public.wallet_cases c on c.id=t.case_id and c.owner_id=p_owner
  where t.case_id=p_case and t.version=p_version
$$;

create function public.edit_wallet_assistant_thread(p_owner uuid, p_case uuid, p_version integer, p_thread uuid,
  p_revision integer, p_title text, p_archived boolean)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  row_state public.wallet_assistant_threads%rowtype;
begin
  if not exists (select from public.wallet_cases c join public.wallet_case_versions v on c.id=v.case_id
    where c.id=p_case and c.owner_id=p_owner and v.version=p_version) then return 'not_found'; end if;
  if p_revision=0 then
    insert into public.wallet_assistant_threads(case_id,version,id,title) values(p_case,p_version,p_thread,p_title)
      on conflict (case_id,version,id) do nothing;
    if found then return 'saved'; end if;
  end if;
  select * into row_state from public.wallet_assistant_threads
    where case_id=p_case and version=p_version and id=p_thread for update;
  if not found then return 'not_found'; end if;
  if (p_title is null or p_title=row_state.title) and (p_archived is null or p_archived=row_state.archived)
    then return 'saved'; end if;
  if p_revision<>row_state.revision then return 'conflict'; end if;
  update public.wallet_assistant_threads set title=coalesce(p_title,title), archived=coalesce(p_archived,archived), revision=revision+1
    where case_id=p_case and version=p_version and id=p_thread;
  return 'saved';
end;
$$;

create function public.record_wallet_thread_question(p_owner uuid, p_case uuid, p_version integer, p_thread uuid, p_request uuid, p_question jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  is_archived boolean;
begin
  if not exists (select from public.wallet_cases c join public.wallet_case_versions v on c.id=v.case_id
    where c.id=p_case and c.owner_id=p_owner and v.version=p_version) then return 'not_found'; end if;
  if p_thread is not null then
    select archived into is_archived from public.wallet_assistant_threads
      where case_id=p_case and version=p_version and id=p_thread for share;
    if not found then return 'not_found'; end if;
  end if;
  if not coalesce(is_archived,false) then
    insert into public.wallet_assistant_questions(case_id,version,thread_id,request_id,question)
      values(p_case,p_version,p_thread,p_request,p_question) on conflict (case_id,version,request_id) do nothing;
    if found then return 'saved'; end if;
  end if;
  if exists (select from public.wallet_assistant_questions where case_id=p_case and version=p_version
    and thread_id is not distinct from p_thread and request_id=p_request and question=p_question) then return 'saved'; end if;
  if is_archived then return 'archived'; end if;
  return 'conflict';
end;
$$;

create function public.list_wallet_thread_questions(p_owner uuid, p_case uuid, p_version integer, p_thread uuid, p_before bigint)
returns table(seq text, asked_at timestamptz, question jsonb)
language sql stable security invoker set search_path = '' as $$
  select q.seq::text,q.asked_at,q.question from public.wallet_assistant_questions q
  join public.wallet_cases c on c.id=q.case_id and c.owner_id=p_owner
  where q.case_id=p_case and q.version=p_version and q.thread_id is not distinct from p_thread and (p_before is null or q.seq<p_before)
  order by q.seq desc limit 21
$$;

create or replace function public.list_wallet_assistant_questions(p_owner uuid,p_case uuid,p_version integer,p_before bigint)
returns table(seq text, asked_at timestamptz, question jsonb)
language sql stable security invoker set search_path = '' as $$
  select * from public.list_wallet_thread_questions(p_owner,p_case,p_version,null,p_before)
$$;
create or replace function public.record_wallet_assistant_question(p_owner uuid,p_case uuid,p_version integer,p_request uuid,p_question jsonb)
returns text language sql security invoker set search_path = '' as $$
  select public.record_wallet_thread_question(p_owner,p_case,p_version,null,p_request,p_question)
$$;

revoke all on function public.list_wallet_assistant_threads(uuid,uuid,integer), public.edit_wallet_assistant_thread(uuid,uuid,integer,uuid,integer,text,boolean),
  public.record_wallet_thread_question(uuid,uuid,integer,uuid,uuid,jsonb),public.list_wallet_thread_questions(uuid,uuid,integer,uuid,bigint)
  from public,anon,authenticated;
grant execute on function public.list_wallet_assistant_threads(uuid,uuid,integer), public.edit_wallet_assistant_thread(uuid,uuid,integer,uuid,integer,text,boolean),
  public.record_wallet_thread_question(uuid,uuid,integer,uuid,uuid,jsonb),public.list_wallet_thread_questions(uuid,uuid,integer,uuid,bigint)
  to service_role;
