-- Wave D1a «Первое решение», migration 2 of 2: after the deploy and the PT checks (plan.md, D1a; 00-security.md C-41,
-- section 9: one operation that deletes rows less). A personal list is an input of a live scheme, and an immutable run
-- names its entries, so an entry or a list is never deleted: «delete» is an expiry mark or an archive mark, written by
-- the functions of 20261217040000 with one 'list.change' journal row each. Its name sorts after every adding migration
-- of the night: it is the last step of the release (docs/RELEASE.ru.md, step 9).
--
-- The server role keeps reading and adding rows and may write only the two marks and the reason of an entry brought
-- back. The insert without the fresh-code flag, which the previous release called, goes.
begin;

revoke all on public.wallet_named_lists, public.wallet_named_entries from service_role;
grant select, insert on public.wallet_named_lists, public.wallet_named_entries to service_role;
grant update (archived_at) on public.wallet_named_lists to service_role;
grant update (valid_until, reason) on public.wallet_named_entries to service_role;

drop function public.wallet_named_insert(uuid, uuid, jsonb);

commit;
