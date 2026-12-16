-- Named lists hold wallet addresses only (00-security.md, C-41 and T-36). 20261216130000 deleted the other kinds;
-- this narrows the column, so an e-mail, phone, IP, country, document number or application cannot be written again.
-- Apply after 20261216130000; it fails, and changes nothing, while a row of another kind is left.
begin;

alter table public.wallet_named_entries drop constraint wallet_named_entries_kind_check;
alter table public.wallet_named_entries add constraint wallet_named_entries_kind_check check (kind = 'wallet_address');

commit;
