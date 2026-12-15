-- Auth deletes users with a role that cannot read case rows or write the private index.
-- The fixed-search-path function runs only from the four source-table triggers.
alter function wallet_mentions_private.sync() security definer;

revoke execute on function wallet_mentions_private.sync() from public, anon, authenticated, service_role;
revoke execute on function wallet_mentions_private.index_source(uuid, text, uuid, integer, timestamptz, jsonb) from public, anon, authenticated, service_role;
revoke execute on function wallet_mentions_private.report_hits(jsonb) from public, anon, authenticated, service_role;
revoke execute on function wallet_mentions_private.items(jsonb) from public, anon, authenticated, service_role;
