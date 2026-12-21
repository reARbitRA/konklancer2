-- SPEC-014: durable storage for the Vercel-native Konklancer API.
-- All writes use the server-side Supabase service credential from Vercel.
create extension if not exists pgcrypto;

create table if not exists public.konklancer_bids (
  id uuid primary key default gen_random_uuid(),
  project_id text not null,
  platform text not null default '',
  category text not null default '',
  title text not null default '',
  budget_bid numeric not null default 0 check (budget_bid >= 0),
  bid_at timestamptz not null default now(),
  status text not null default 'sent' check (status in ('sent', 'won', 'lost', 'no_reply', 'withdrawn')),
  outcome_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists konklancer_bids_project_id_idx on public.konklancer_bids (project_id);
create index if not exists konklancer_bids_bid_at_idx on public.konklancer_bids (bid_at desc);
create index if not exists konklancer_bids_status_idx on public.konklancer_bids (status);

create table if not exists public.konklancer_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.konklancer_seen_projects (
  project_id text primary key,
  first_seen timestamptz not null default now(),
  bids_at_seen integer,
  budget_text text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.konklancer_bids enable row level security;
alter table public.konklancer_settings enable row level security;
alter table public.konklancer_seen_projects enable row level security;

revoke all on public.konklancer_bids from anon, authenticated;
revoke all on public.konklancer_settings from anon, authenticated;
revoke all on public.konklancer_seen_projects from anon, authenticated;
grant all on public.konklancer_bids to service_role;
grant all on public.konklancer_settings to service_role;
grant all on public.konklancer_seen_projects to service_role;
