-- Intelligence upgrades (PR #73):
--   1. public.calls.search_queries_json: live search fan-out queries returned
--      by Gemini (webSearchQueries), OpenAI (web_search_call), and Anthropic
--      (server_tool_use web_search) at $0 extra API cost.
--   2. public.run_source_checks: active SSRF-guarded verification of top cited
--      third-party URLs so Sources & Outreach distinguishes confirmed missing
--      placements from pages where the brand already appears in the body.
--
-- Aligns with migration 0015 (account_members):
--   - Every row stores the account owner's user_id (brand.user_id).
--   - SELECT policies allow the owner plus any shared account member via
--     private.readable_account_ids().
--   - Direct PostgREST writes are revoked from anon/authenticated; worker and
--     server API routes write via service_role.

alter table public.calls
  add column if not exists search_queries_json jsonb not null default '[]'::jsonb;

create table if not exists public.run_source_checks (
  id                     uuid         primary key default gen_random_uuid(),
  run_id                 uuid         not null references public.runs(id) on delete cascade,
  user_id                uuid         not null references auth.users(id) on delete cascade,
  brand_id               uuid         not null references public.brands(id) on delete cascade,
  source_url             text         not null,
  domain                 text         not null,
  http_status            integer,
  brand_mentioned        boolean,
  competitors_mentioned  text[]       not null default '{}',
  excerpt                text,
  error_reason           text,
  checked_at             timestamptz  not null default now(),
  unique (run_id, source_url)
);

create index if not exists run_source_checks_run_idx
  on public.run_source_checks(run_id);
create index if not exists run_source_checks_brand_idx
  on public.run_source_checks(brand_id, checked_at desc);
create index if not exists run_source_checks_user_idx
  on public.run_source_checks(user_id);

alter table public.run_source_checks enable row level security;

drop policy if exists run_source_checks_select_own on public.run_source_checks;
create policy run_source_checks_select_own
  on public.run_source_checks for select
  using (user_id = any (array(select private.readable_account_ids())));

revoke all on table public.run_source_checks from anon, authenticated;
grant select on table public.run_source_checks to authenticated;
grant all on table public.run_source_checks to service_role;
