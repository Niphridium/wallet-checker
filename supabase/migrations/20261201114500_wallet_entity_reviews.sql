create table public.wallet_entity_reviews (
  id uuid primary key,
  entry_id uuid not null references public.wallet_personal_addresses(id) on delete cascade,
  revision integer not null check (revision > 0),
  label text not null,
  label_category text not null check (label_category in ('blacklist', 'trusted')),
  label_source text not null,
  label_updated_at timestamptz not null,
  decision text not null check (decision in ('confirmed', 'disputed', 'outdated')),
  confidence text check (confidence in ('low', 'medium', 'high')),
  rationale text not null check (char_length(btrim(rationale)) between 1 and 500),
  evidence_url text check (char_length(evidence_url) <= 1000 and evidence_url ~* '^https?://'),
  reviewed_at timestamptz not null default clock_timestamp(),
  unique (entry_id, revision),
  check ((decision = 'confirmed') = (confidence is not null)),
  check (decision <> 'confirmed' or evidence_url is not null)
);

alter table public.wallet_entity_reviews enable row level security;
revoke all on public.wallet_entity_reviews from public, anon, authenticated, service_role;
grant select on public.wallet_entity_reviews to authenticated;
grant select, insert on public.wallet_entity_reviews to service_role;
create policy wallet_entity_reviews_owner_read on public.wallet_entity_reviews for select to authenticated using (exists (
  select 1 from public.wallet_personal_addresses entry
  where entry.id = entry_id and entry.owner_id = (select auth.uid())
));

create function public.record_wallet_entity_review(p_owner uuid, p_entry uuid, p_id uuid, p_expected integer,
  p_label_updated_at timestamptz, p_decision text, p_confidence text, p_rationale text, p_evidence_url text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  entry public.wallet_personal_addresses%rowtype;
  previous public.wallet_entity_reviews%rowtype;
  latest_revision integer;
  inserted uuid;
begin
  select * into entry from public.wallet_personal_addresses where id = p_entry and owner_id = p_owner for update;
  if not found then return 'not_found'; end if;

  select * into previous from public.wallet_entity_reviews where id = p_id and entry_id = p_entry;
  if found then
    if previous.label_updated_at = p_label_updated_at and previous.revision = p_expected + 1
      and previous.decision = p_decision and previous.confidence is not distinct from p_confidence
      and previous.rationale = p_rationale and previous.evidence_url is not distinct from p_evidence_url then
      return 'saved';
    end if;
    return 'conflict';
  end if;

  if not entry.active then return 'archived'; end if;
  select coalesce(max(revision), 0) into latest_revision from public.wallet_entity_reviews where entry_id = p_entry;
  if entry.updated_at is distinct from p_label_updated_at or latest_revision is distinct from p_expected then
    return 'conflict';
  end if;

  insert into public.wallet_entity_reviews(id, entry_id, revision, label, label_category, label_source,
    label_updated_at, decision, confidence, rationale, evidence_url)
  values (p_id, entry.id, latest_revision + 1, entry.label, entry.category, entry.source, entry.updated_at,
    p_decision, p_confidence, p_rationale, p_evidence_url)
  on conflict (id) do nothing returning id into inserted;
  return case when inserted is null then 'conflict' else 'saved' end;
end;
$$;

revoke all on function public.record_wallet_entity_review(uuid, uuid, uuid, integer, timestamptz, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_wallet_entity_review(uuid, uuid, uuid, integer, timestamptz, text, text, text, text)
  to service_role;
