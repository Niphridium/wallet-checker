-- Every case save stores a complete copy, and a frozen package can hold about 5.6 MB. Without a ceiling one
-- account could fill the free 500 MB database in minutes, and then saving stops for everybody.
-- Every new version also writes all its addresses into wallet_address_mentions again (one row each, held
-- in the table and in two indexes of the same width), which can be ten times the version itself.
-- Budget: 100 MB per owner for case versions, packages and the owner's address index together
-- (index rows counted three times for the two indexes). A save over it fails with WC413,
-- which the API answers with 409 case_storage_limit. Rows that exist stay readable. A frozen package refused
-- this way is still served to the owner, only not stored (src/lib/cases/dossier-package.ts).
-- Before applying, look at the current use (the owner step in README) so existing cases can still be saved.
begin;

create or replace function public.enforce_wallet_case_storage_budget() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  case_owner uuid;
  used bigint;
  added bigint;
  budget constant bigint := 100 * 1024 * 1024;
begin
  select owner_id into case_owner from public.wallet_cases where id = new.case_id;
  if case_owner is null then return new; end if;
  -- One save at a time per owner, so parallel saves cannot pass the budget together.
  perform pg_advisory_xact_lock(hashtextextended('wallet_case_storage:' || case_owner::text, 0));
  -- The size of the whole new row: one expression for both tables (PL/pgSQL checks every field it names).
  added := pg_column_size(new);
  select coalesce(sum(pg_column_size(v.document)), 0) into used
    from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id where c.owner_id = case_owner;
  used := used + (select coalesce(sum(pg_column_size(p.archive_base64)), 0)
    from public.wallet_case_packages p join public.wallet_cases c on c.id = p.case_id where c.owner_id = case_owner);
  used := used + 3 * (select coalesce(sum(pg_column_size(m.*)), 0) from public.wallet_address_mentions m where m.owner_id = case_owner);
  if used + added > budget then
    raise exception using errcode = 'WC413', message = 'case_storage_limit';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_wallet_case_storage_budget() from public, anon, authenticated;

drop trigger if exists wallet_case_versions_storage_budget on public.wallet_case_versions;
create trigger wallet_case_versions_storage_budget before insert on public.wallet_case_versions
  for each row execute function public.enforce_wallet_case_storage_budget();
drop trigger if exists wallet_case_packages_storage_budget on public.wallet_case_packages;
create trigger wallet_case_packages_storage_budget before insert on public.wallet_case_packages
  for each row execute function public.enforce_wallet_case_storage_budget();

commit;
