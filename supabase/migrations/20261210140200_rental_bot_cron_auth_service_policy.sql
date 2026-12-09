create policy "Service role reads scheduled collector auth" on public.rental_bot_cron_auth for select to service_role using (true);
