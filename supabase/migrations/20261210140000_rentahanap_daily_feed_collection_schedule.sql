-- Daily 09:00 Philippine time (01:00 UTC) collection of enabled, authorized RSS/JSON feeds.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.rental_bot_cron_auth (
  id boolean primary key default true check (id),
  secret_hash text not null,
  created_at timestamptz not null default now()
);
alter table public.rental_bot_cron_auth enable row level security;
revoke all on public.rental_bot_cron_auth from anon, authenticated;
grant select on public.rental_bot_cron_auth to service_role;
grant select, update on public.rental_sources to service_role;
grant select, insert, update on public.rental_source_runs to service_role;
grant select, insert, update on public.property_import_batches to service_role;
grant select, insert, update on public.property_import_rows to service_role;
grant select on public.properties to service_role;

do $$
declare token text := encode(gen_random_bytes(32), 'hex');
begin
  insert into public.rental_bot_cron_auth(id,secret_hash)
  values (true,encode(digest(token,'sha256'),'hex'))
  on conflict (id) do update set secret_hash=excluded.secret_hash,created_at=now();
  perform vault.create_secret(token,'rentahanap_daily_cron_token','Private token for the daily Rentahanap feed collection job');
end $$;

select cron.schedule(
  'rentahanap-daily-feed-collection',
  '0 1 * * *',
  $job$
    select net.http_post(
      url := 'https://negpzbenqxcosmsmhfzx.supabase.co/functions/v1/rentahanap-collect-rental-feeds',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-rental-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='rentahanap_daily_cron_token')
      ),
      body := '{"trigger":"scheduled"}'::jsonb
    );
  $job$
);
