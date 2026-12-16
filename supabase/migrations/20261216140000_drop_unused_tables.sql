-- Drop the 13 tables no page, API route or job uses any more: community reports, alert webhooks, demo reviews,
-- report API keys, demo transfer workspaces, case reviews and demo list hits. Each table goes with its policies,
-- triggers and indexes. The functions that only read or wrote these tables go too: Postgres does not tie a function
-- body to the tables it names, so they would stay behind and fail when called.
-- The trigger that queued a webhook delivery for every monitoring alert sits on a table that stays; it goes first.
-- No CASCADE: anything else that still depends on a dropped table stops the migration instead of disappearing with it.
-- wallet_case_stream_leases stays. Apply after a full backup and after 20261216130000. Safe to run twice.
begin;
set local lock_timeout = '10s';

drop trigger if exists wallet_alert_deliveries_enqueue on public.wallet_monitor_events;

drop table if exists public.community_evidence;
drop table if exists public.community_actions;
drop table if exists public.community_reports;
drop table if exists public.community_moderators;
drop table if exists public.wallet_alert_deliveries;
drop table if exists public.wallet_alert_webhooks;
drop table if exists public.wallet_demo_application_reviews;
drop table if exists public.wallet_demo_review_workflows;
drop table if exists public.wallet_transaction_api_checks;
drop table if exists public.wallet_report_api_keys;
drop table if exists public.wallet_demo_transfer_workspaces;
drop table if exists public.wallet_case_reviews;
drop table if exists public.wallet_demo_list_hits;

drop function if exists public.community_touch();
drop function if exists public.community_actions_append_only();
drop function if exists public.queue_wallet_alert_delivery();
drop function if exists public.enable_wallet_alert_webhook(uuid, text);
drop function if exists public.disable_wallet_alert_webhook(uuid, uuid);
drop function if exists public.claim_wallet_alert_deliveries();
drop function if exists public.latest_wallet_demo_reviews(uuid);
drop function if exists public.record_wallet_demo_review(uuid, text, uuid, integer, text, text, text, boolean, integer, text[], text);
drop function if exists public.save_wallet_demo_workflow(uuid, text, uuid, integer, text[]);
drop function if exists public.create_wallet_report_api_key(uuid, uuid, text, text, integer);
drop function if exists public.create_wallet_report_api_key(uuid, uuid, text, text, integer, text);
drop function if exists public.revoke_wallet_report_api_key(uuid, uuid);
drop function if exists public.read_wallet_report_with_key(text, uuid);
drop function if exists public.read_wallet_transaction_with_key(text, uuid);
drop function if exists public.claim_wallet_transaction_api_check(text, uuid, jsonb);
drop function if exists public.finish_wallet_transaction_api_check(text, uuid, uuid, text, jsonb);
drop function if exists public.start_wallet_case_review(uuid, uuid, uuid, integer, text);
drop function if exists public.update_wallet_case_review(uuid, uuid, text, text, text);
drop function if exists public.resubmit_wallet_case_review(uuid, uuid, uuid, integer, uuid, text);
drop function if exists public.list_wallet_case_review_inbox(uuid, text, text, text, integer);
drop function if exists public.wallet_demo_screen(uuid, jsonb, uuid, text, jsonb);

commit;
