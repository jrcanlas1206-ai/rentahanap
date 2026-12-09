create table if not exists public.listing_assistant_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  state text not null default 'active' check (state in ('active','submitted','expired')),
  history jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array'),
  draft jsonb not null default '{}'::jsonb check (jsonb_typeof(draft) = 'object'),
  message_count integer not null default 0 check (message_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days')
);
create table if not exists public.listing_assistant_submissions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.listing_assistant_sessions(id) on delete set null,
  linked_owner_id uuid references auth.users(id) on delete set null,
  owner_name text not null,
  owner_email text,
  owner_phone text not null,
  owner_type text not null default 'owner' check (owner_type in ('owner','authorized_agent','property_manager')),
  authorization_confirmed boolean not null default false,
  listing_data jsonb not null default '{}'::jsonb check (jsonb_typeof(listing_data) = 'object'),
  photo_urls text[] not null default '{}',
  missing_fields text[] not null default '{}',
  verification_flags jsonb not null default '[]'::jsonb check (jsonb_typeof(verification_flags) = 'array'),
  completeness_score integer not null default 0 check (completeness_score between 0 and 100),
  status text not null default 'pending_review' check (status in ('pending_review','needs_information','approved','rejected','converted')),
  admin_notes text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists listing_assistant_sessions_expires_at_idx on public.listing_assistant_sessions (expires_at);
create index if not exists listing_assistant_submissions_status_submitted_idx on public.listing_assistant_submissions (status, submitted_at desc);
create index if not exists listing_assistant_submissions_phone_idx on public.listing_assistant_submissions (owner_phone);
alter table public.listing_assistant_sessions enable row level security;
alter table public.listing_assistant_submissions enable row level security;
revoke all on public.listing_assistant_sessions from anon, authenticated;
revoke all on public.listing_assistant_submissions from anon, authenticated;
grant all on public.listing_assistant_sessions to service_role;
grant all on public.listing_assistant_submissions to service_role;
grant select, update on public.listing_assistant_submissions to authenticated;
drop policy if exists "Admins can view listing assistant submissions" on public.listing_assistant_submissions;
create policy "Admins can view listing assistant submissions" on public.listing_assistant_submissions
for select to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
drop policy if exists "Admins can update listing assistant submissions" on public.listing_assistant_submissions;
create policy "Admins can update listing assistant submissions" on public.listing_assistant_submissions
for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
