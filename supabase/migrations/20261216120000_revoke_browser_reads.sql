-- The site reads every table on the server with the owner filter; no page reads a table from the browser.
-- Remove the old direct read rights so a signed-in token cannot query tables past the site's limits.
-- The server role keeps its rights. Safe to apply before or after the release of the matching code.
begin;
revoke select on public.wallet_reports from anon, authenticated;
drop policy if exists reports_owner_read on public.wallet_reports;
revoke select on public.wallet_monitors from anon, authenticated;
drop policy if exists monitors_owner_read on public.wallet_monitors;
revoke select on public.wallet_monitor_events from anon, authenticated;
drop policy if exists events_owner_read on public.wallet_monitor_events;
revoke select on public.wallet_personal_addresses from anon, authenticated;
drop policy if exists personal_addresses_owner_read on public.wallet_personal_addresses;
revoke select on public.wallet_monitor_alert_history from anon, authenticated;
drop policy if exists wallet_monitor_alert_history_owner_read on public.wallet_monitor_alert_history;
revoke select on public.wallet_check_batches from anon, authenticated;
drop policy if exists wallet_check_batches_owner_read on public.wallet_check_batches;
revoke select on public.wallet_check_batch_rows from anon, authenticated;
drop policy if exists wallet_check_batch_rows_owner_read on public.wallet_check_batch_rows;
revoke select on public.wallet_entity_reviews from anon, authenticated;
drop policy if exists wallet_entity_reviews_owner_read on public.wallet_entity_reviews;
revoke select on public.wallet_demo_application_reviews from anon, authenticated;
drop policy if exists wallet_demo_application_reviews_owner_read on public.wallet_demo_application_reviews;
revoke select on public.wallet_demo_review_workflows from anon, authenticated;
drop policy if exists wallet_demo_review_workflows_owner_read on public.wallet_demo_review_workflows;
commit;
