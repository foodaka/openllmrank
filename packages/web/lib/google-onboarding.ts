// Starting a brand from Google Search Console (beta, google_search flag).
//
// A connection made on the add-brand page has no brand yet: it sits in
// gsc_connections with brand_id null (migration 0019), keyed by the
// signed-in user (connected_by), until the brand is saved. Then
// attachOnboarding() hangs it on the new brand and the normal per-brand
// code in lib/google-search.ts takes over.
//
// Same access model as lib/google-search.ts: service role only, and every
// caller has already resolved the signed-in user and checked the flag.

import {
  GscClient,
  fetchDraftQueries,
  gscTokenKey,
  rankSitesForWebsite,
  tokenSource,
  websiteFromSiteUrl,
  type DraftQuery,
  type GscSite,
} from "@openllmrank/shared/gsc";
import { revokeAtGoogle, syncBrandNow } from "./google-search";
import { serviceClient } from "./supabase-server";

export type GscOnboarding = {
  id: string;
  google_email: string | null;
  site_url: string | null;
};

type OnboardingRow = GscOnboarding & { refresh_token_enc: string; created_at: string };

/** A sign-in left unfinished this long is deleted and its token revoked. */
export const ONBOARDING_TTL_MS = 24 * 60 * 60 * 1000;

async function loadRow(userId: string): Promise<OnboardingRow | null> {
  const { data } = await serviceClient()
    .from("gsc_connections")
    .select("id,google_email,site_url,refresh_token_enc,created_at")
    .is("brand_id", null)
    .eq("connected_by", userId)
    .maybeSingle();
  return (data as OnboardingRow | null) ?? null;
}

async function deleteRow(row: OnboardingRow): Promise<void> {
  // Only while it is still waiting: never a connection a brand now owns.
  await serviceClient().from("gsc_connections").delete().eq("id", row.id).is("brand_id", null);
  await revokeAtGoogle(row.refresh_token_enc);
}

/** The signed-in user's connection that is waiting for a brand, if any. Never returns the token. */
export async function getOnboarding(userId: string): Promise<GscOnboarding | null> {
  const row = await loadRow(userId);
  if (!row) return null;
  if (Date.now() - new Date(row.created_at).getTime() > ONBOARDING_TTL_MS) {
    await deleteRow(row);
    return null;
  }
  return { id: row.id, google_email: row.google_email, site_url: row.site_url };
}

/** Store a fresh sign-in, replacing (and revoking) any earlier unfinished one. */
export async function saveOnboarding(args: {
  userId: string;
  accountId: string;
  googleEmail: string | null;
  refreshTokenEnc: string;
}): Promise<void> {
  const previous = await loadRow(args.userId);
  if (previous) await deleteRow(previous);
  const { error } = await serviceClient().from("gsc_connections").insert({
    brand_id: null,
    user_id: args.accountId,
    connected_by: args.userId,
    google_email: args.googleEmail,
    site_url: null,
    refresh_token_enc: args.refreshTokenEnc,
    status: "pending_property",
  });
  if (error) throw new Error(error.message);
}

export async function discardOnboarding(userId: string): Promise<void> {
  const row = await loadRow(userId);
  if (row) await deleteRow(row);
}

function clientFor(row: OnboardingRow): GscClient {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set.");
  return new GscClient({
    getAccessToken: tokenSource({ refreshTokenEnc: row.refresh_token_enc, key: gscTokenKey(), clientId, clientSecret }),
  });
}

/** Properties the connected Google account can read, domain properties first. */
export async function listOnboardingSites(userId: string): Promise<GscSite[]> {
  const row = await loadRow(userId);
  if (!row) return [];
  const sites = await clientFor(row).listSites();
  return rankSitesForWebsite(sites, null).sort(
    (a, b) => Number(b.siteUrl.startsWith("sc-domain:")) - Number(a.siteUrl.startsWith("sc-domain:")),
  );
}

export type SelectResult = { ok: true } | { ok: false; status: number; error: string };

/** Choose (or clear, with null) the property the new brand will be built from. */
export async function selectOnboardingProperty(userId: string, siteUrl: string | null): Promise<SelectResult> {
  const row = await loadRow(userId);
  if (!row) return { ok: false, status: 409, error: "Connect Google Search Console first." };
  if (siteUrl !== null) {
    const sites = await clientFor(row).listSites();
    if (!sites.some((s) => s.siteUrl === siteUrl)) {
      return { ok: false, status: 400, error: "That property isn't available to the connected Google account." };
    }
  }
  const { error } = await serviceClient()
    .from("gsc_connections")
    .update({ site_url: siteUrl })
    .eq("id", row.id)
    .is("brand_id", null);
  if (error) return { ok: false, status: 500, error: "Could not save that property." };
  return { ok: true };
}

export type GoogleDraft = {
  siteUrl: string;
  website: string | null;
  googleEmail: string | null;
  queries: DraftQuery[];
  /** Set when Google didn't return the searches; the form still works. */
  queriesError: string | null;
};

/** What the chosen property gives the add-brand form. */
export async function loadGoogleDraft(userId: string): Promise<GoogleDraft | null> {
  const row = await loadRow(userId);
  if (!row?.site_url) return null;
  let queries: DraftQuery[] = [];
  let queriesError: string | null = null;
  try {
    queries = await fetchDraftQueries({ client: clientFor(row), siteUrl: row.site_url });
  } catch (e) {
    queriesError = (e as Error).message;
  }
  return {
    siteUrl: row.site_url,
    website: websiteFromSiteUrl(row.site_url),
    googleEmail: row.google_email,
    queries,
    queriesError,
  };
}

/** Real searches for the AI draft to build questions on, if this user started from Google. */
export async function draftQueriesFor(userId: string, website: string): Promise<string[]> {
  try {
    const row = await loadRow(userId);
    if (!row?.site_url) return [];
    const own = websiteFromSiteUrl(row.site_url);
    const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");
    if (!own || !host(website).endsWith(host(own))) return [];
    const queries = await fetchDraftQueries({ client: clientFor(row), siteUrl: row.site_url, limit: 25 });
    return queries.map((q) => q.query);
  } catch {
    return [];
  }
}

/**
 * Hang the waiting connection on the brand that was just created. Only when
 * the form was drafted from this same property (`siteUrl`). Returns true
 * when a connection was attached; the caller then starts the first sync.
 */
export async function attachOnboarding(args: {
  userId: string;
  brandId: string;
  brandOwnerId: string;
  siteUrl: string;
}): Promise<boolean> {
  const row = await loadRow(args.userId);
  if (!row?.site_url || row.site_url !== args.siteUrl) return false;
  const { data, error } = await serviceClient()
    .from("gsc_connections")
    .update({
      brand_id: args.brandId,
      user_id: args.brandOwnerId,
      status: "active",
      last_sync_error: null,
      sync_started_at: null,
    })
    .eq("id", row.id)
    .is("brand_id", null)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/** The first 16-month import for a brand that started from Google. Never throws. */
export async function firstSync(brandId: string): Promise<void> {
  try {
    const result = await syncBrandNow(brandId);
    if (!result.ok) console.warn("[google-onboarding] first sync failed", { brand_id: brandId, error: result.error });
  } catch (e) {
    console.error("[google-onboarding] first sync threw", { brand_id: brandId, message: (e as Error).message });
  }
}
