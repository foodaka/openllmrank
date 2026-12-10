-- Google Search Console (beta, behind the google_search feature flag).
--
--   gsc_connections  one per brand: which Google account and Search Console
--                    property it reads, the encrypted refresh token
--                    (AES-256-GCM, key in GSC_TOKEN_KEY), and sync status.
--   gsc_snapshots    one row per successful sync: the whole snapshot as
--                    JSON (packages/shared/src/gsc/snapshot.ts). The app
--                    keeps the most recent few and prunes older ones.
--
-- Access model: NO anon/authenticated access at all (like 0014). The beta
-- flag lives in app code, so letting the browser role read these tables
-- would let any account member bypass it through PostgREST. The web tier
-- authorizes the brand via RLS on brands, checks the flag, then reads and
-- writes here with the service role.
--
-- Disconnecting deletes the connection AND the snapshots (the brand FK
-- cascades handle brand deletion).

create table public.gsc_connections (
  id                 uuid         primary key default gen_random_uuid(),
  brand_id           uuid         not null unique references public.brands(id) on delete cascade,
  user_id            uuid         not null references auth.users(id) on delete cascade,
  connected_by       uuid         references auth.users(id) on delete set null,
  google_email       text,
  -- Null until the user picks a property after the OAuth round trip.
  site_url           text,
  refresh_token_enc  text         not null,
  status             text         not null default 'pending_property'
    constraint gsc_connections_status check (status in ('pending_property', 'active', 'reconnect', 'api_disabled', 'error')),
  last_synced_at     timestamptz,
  last_sync_error    text,
  sync_started_at    timestamptz,
  created_at         timestamptz  not null default now(),
  updated_at         timestamptz  not null default now()
);

create index gsc_connections_user_idx on public.gsc_connections(user_id);
create index gsc_connections_due_idx on public.gsc_connections(status, last_synced_at);

create trigger gsc_connections_touch_updated_at
  before update on public.gsc_connections
  for each row execute function public.touch_updated_at();

alter table public.gsc_connections enable row level security;
-- Deliberately NO policies; the service role bypasses RLS.
revoke all on table public.gsc_connections from anon, authenticated;
grant all on table public.gsc_connections to service_role;

create table public.gsc_snapshots (
  id          uuid         primary key default gen_random_uuid(),
  brand_id    uuid         not null references public.brands(id) on delete cascade,
  user_id     uuid         not null references auth.users(id) on delete cascade,
  site_url    text         not null,
  window_end  date         not null,
  data        jsonb        not null,
  synced_at   timestamptz  not null default now()
);

create index gsc_snapshots_brand_synced_idx on public.gsc_snapshots(brand_id, synced_at desc);
create index gsc_snapshots_user_idx on public.gsc_snapshots(user_id);

alter table public.gsc_snapshots enable row level security;
-- Deliberately NO policies; the service role bypasses RLS.
revoke all on table public.gsc_snapshots from anon, authenticated;
grant all on table public.gsc_snapshots to service_role;
