-- Shared access: let a second login read (and, through the web tier, act on)
-- an account it does not own.
--
--   account_members  one row per extra login. member_user_id is the primary
--                    key, so a login belongs to at most one shared account.
--
-- Every tenant row keeps its single owner in user_id. Members never own rows;
-- the web tier writes on the owner's behalf after checking the session.
--
-- Widens SELECT only. The insert/update/delete policies on brands still say
-- auth.uid() = user_id, so a member cannot write through PostgREST.
--
-- Apply before deploying the web tier that reads this table, and add members
-- only after that deploy: the older billing routes trust RLS alone, so a
-- member added early could open the owner's Stripe portal.

create table public.account_members (
  member_user_id  uuid         primary key references auth.users(id) on delete cascade,
  owner_user_id   uuid         not null references auth.users(id) on delete cascade,
  created_at      timestamptz  not null default now(),
  constraint account_members_not_self check (member_user_id <> owner_user_id)
);

create index account_members_owner_idx on public.account_members(owner_user_id);

alter table public.account_members enable row level security;

-- A login can see its own membership and nothing else.
create policy account_members_select_self
  on public.account_members for select
  using (auth.uid() = member_user_id);

-- Service role writes only. Hosted Supabase grants new tables to anon and
-- authenticated by default, and TRUNCATE is not subject to RLS.
revoke all on table public.account_members from anon, authenticated;
grant select on table public.account_members to authenticated;
grant all on table public.account_members to service_role;

-- The accounts the caller may read: their own, plus the one they are a member
-- of. Not transitive: a member of B does not reach an account B is a member of.
-- Security definer so the policies below do not depend on account_members'
-- own policy. It lives outside `public` so PostgREST does not expose it, and
-- takes no arguments so it can only ever answer for the caller.
create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

create function private.readable_account_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid()
  union all
  select m.owner_user_id
  from public.account_members m
  where m.member_user_id = auth.uid()
$$;

revoke all on function private.readable_account_ids() from public;
-- anon too: these policies apply to every role, and anon must keep getting
-- zero rows rather than a permission error. auth.uid() is null for anon.
grant execute on function private.readable_account_ids() to anon, authenticated, service_role;

-- `= any (array(select ...))` evaluates the function once per query and still
-- uses the user_id indexes. A per-row function call on `calls` would not.
alter policy brands_select_own on public.brands
  using (user_id = any (array(select private.readable_account_ids())));
alter policy jobs_select_own on public.jobs
  using (user_id = any (array(select private.readable_account_ids())));
alter policy runs_select_own on public.runs
  using (user_id = any (array(select private.readable_account_ids())));
alter policy prompts_select_own on public.prompts
  using (user_id = any (array(select private.readable_account_ids())));
alter policy calls_select_own on public.calls
  using (user_id = any (array(select private.readable_account_ids())));
alter policy citations_select_own on public.citations
  using (user_id = any (array(select private.readable_account_ids())));
alter policy subscriptions_select_own on public.subscriptions
  using (user_id = any (array(select private.readable_account_ids())));
alter policy run_metrics_select_own on public.run_metrics
  using (user_id = any (array(select private.readable_account_ids())));
