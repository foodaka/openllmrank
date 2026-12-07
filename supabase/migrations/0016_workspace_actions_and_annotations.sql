-- Brand workspace persistence: action checklist states & trend-chart annotations.
--
-- Aligns with migration 0015 (account_members):
--   - Every row stores the account owner's user_id (brand.user_id).
--   - SELECT policies allow the owner plus any shared account member via
--     private.readable_account_ids().
--   - Direct PostgREST writes are revoked from anon/authenticated; the web
--     tier authorizes brand access via userClient() (RLS) and writes on the
--     owner's behalf via service_role.

-- ---------------------------------------------------------------------------
-- brand_annotations: user-logged changes shown on the visibility trend chart
-- ---------------------------------------------------------------------------
create table public.brand_annotations (
  id            uuid         primary key default gen_random_uuid(),
  user_id       uuid         not null references auth.users(id) on delete cascade,
  brand_id      uuid         not null references public.brands(id) on delete cascade,
  annotated_at  timestamptz  not null default now(),
  label         text         not null
    constraint brand_annotations_label_len check (char_length(trim(label)) between 1 and 200),
  note          text,
  created_at    timestamptz  not null default now()
);

create index brand_annotations_brand_idx
  on public.brand_annotations(brand_id, annotated_at asc);
create index brand_annotations_user_idx
  on public.brand_annotations(user_id);

alter table public.brand_annotations enable row level security;

create policy brand_annotations_select_own
  on public.brand_annotations for select
  using (user_id = any (array(select private.readable_account_ids())));

revoke all on table public.brand_annotations from anon, authenticated;
grant select on table public.brand_annotations to authenticated;
grant all on table public.brand_annotations to service_role;

-- ---------------------------------------------------------------------------
-- brand_action_states: tracks whether a brand's recommended actions are open,
-- shipped, or dismissed. Keyed by (brand_id, action_key).
-- ---------------------------------------------------------------------------
create table public.brand_action_states (
  id          uuid         primary key default gen_random_uuid(),
  user_id     uuid         not null references auth.users(id) on delete cascade,
  brand_id    uuid         not null references public.brands(id) on delete cascade,
  action_key  text         not null
    constraint brand_action_states_key_len check (char_length(trim(action_key)) between 1 and 200),
  status      text         not null
    constraint brand_action_states_status check (status in ('open', 'shipped', 'dismissed')),
  shipped_at  timestamptz,
  updated_at  timestamptz  not null default now(),
  unique (brand_id, action_key)
);

create index brand_action_states_brand_idx
  on public.brand_action_states(brand_id);
create index brand_action_states_user_idx
  on public.brand_action_states(user_id);

alter table public.brand_action_states enable row level security;

create policy brand_action_states_select_own
  on public.brand_action_states for select
  using (user_id = any (array(select private.readable_account_ids())));

create trigger brand_action_states_touch_updated_at
  before update on public.brand_action_states
  for each row execute function public.touch_updated_at();

revoke all on table public.brand_action_states from anon, authenticated;
grant select on table public.brand_action_states to authenticated;
grant all on table public.brand_action_states to service_role;
