-- Rentahanap authorized rental feed registry and collection audit.
-- Sources are disabled by default. Only admin-configured feeds with documented permission can run.
create table if not exists public.rental_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  feed_url text not null check (feed_url ~ '^https?://'),
  feed_format text not null default 'rss' check (feed_format in ('rss','json')),
  permission_reference text not null check (char_length(btrim(permission_reference)) between 3 and 500),
  is_enabled boolean not null default false,
  max_items_per_run integer not null default 50 check (max_items_per_run between 1 and 100),
  last_run_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.rental_sources enable row level security;
grant select, insert, update, delete on public.rental_sources to authenticated;
create policy "Admins manage authorized rental sources" on public.rental_sources
  for all to authenticated
  using (exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'))
  with check (exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
create index if not exists rental_sources_enabled_idx on public.rental_sources(is_enabled) where is_enabled;

create table if not exists public.rental_source_runs (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references public.rental_sources(id) on delete set null,
  source_name text not null,
  triggered_by uuid references auth.users(id) on delete set null,
  trigger_type text not null default 'manual' check (trigger_type in ('manual','scheduled')),
  status text not null default 'running' check (status in ('running','completed','failed')),
  fetched_count integer not null default 0 check (fetched_count >= 0),
  staged_count integer not null default 0 check (staged_count >= 0),
  duplicate_count integer not null default 0 check (duplicate_count >= 0),
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.rental_source_runs enable row level security;
grant select on public.rental_source_runs to authenticated;
create policy "Admins view rental source runs" on public.rental_source_runs
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
create index if not exists rental_source_runs_started_idx on public.rental_source_runs(started_at desc);
