create table public.wallet_tron_transfer_index (
  address text primary key check (address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'),
  window_start_ms bigint not null,
  window_end_ms bigint not null,
  updated_at timestamptz not null,
  transfers jsonb not null check (jsonb_typeof(transfers) = 'array' and jsonb_array_length(transfers) <= 2000),
  check (window_end_ms - window_start_ms = 7776000000)
);

alter table public.wallet_tron_transfer_index enable row level security;
revoke all on public.wallet_tron_transfer_index from public, anon, authenticated, service_role;
grant select, insert, update on public.wallet_tron_transfer_index to service_role;

create function public.publish_tron_transfer_index(
  p_address text, p_window_start_ms bigint, p_window_end_ms bigint, p_transfers jsonb
) returns boolean
language sql
set search_path = ''
as $$
  with saved as (
    insert into public.wallet_tron_transfer_index as index_row
      (address, window_start_ms, window_end_ms, updated_at, transfers)
    values (p_address, p_window_start_ms, p_window_end_ms, clock_timestamp(), p_transfers)
    on conflict (address) do update set
      window_start_ms = excluded.window_start_ms,
      window_end_ms = excluded.window_end_ms,
      updated_at = excluded.updated_at,
      transfers = excluded.transfers
    where index_row.window_end_ms < excluded.window_end_ms
    returning 1
  )
  select exists (select 1 from saved);
$$;

revoke all on function public.publish_tron_transfer_index(text, bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.publish_tron_transfer_index(text, bigint, bigint, jsonb) to service_role;
