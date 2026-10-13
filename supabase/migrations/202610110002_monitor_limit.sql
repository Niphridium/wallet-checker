create or replace function public.enforce_wallet_monitor_limit() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.active then
    perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text, 0));
    if (select count(*) from public.wallet_monitors where owner_id = new.owner_id and active and id <> new.id) >= 5 then
      raise exception 'Maximum 5 active monitors per user';
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger wallet_monitor_limit before insert or update on public.wallet_monitors for each row execute function public.enforce_wallet_monitor_limit();
