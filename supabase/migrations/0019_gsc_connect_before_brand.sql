-- Connect Search Console before the brand exists.
--
-- Adding a brand can now start from Google: sign in, pick a property, and
-- the add-brand form is drafted from it. Until the brand is saved there is
-- no brand to hang the connection on, so brand_id becomes nullable:
--
--   brand_id is null      a connection waiting for its brand ("onboarding").
--                         At most one per signed-in user (connected_by).
--   brand_id is not null  unchanged: one connection per brand.
--
-- The worker's nightly sync joins on brands, so it never sees a waiting row.
-- The web app deletes a waiting row (and revokes its token) when the user
-- cancels, connects again, or leaves it for a day.

alter table public.gsc_connections alter column brand_id drop not null;

create unique index gsc_connections_onboarding_idx
  on public.gsc_connections(connected_by)
  where brand_id is null;
