// Google Search Console in the web app (beta, behind the google_search flag).
//
// The gsc_* tables have no browser-role access (migration 0018): the beta
// flag lives here, in code, so PostgREST must not be a way around it. Every
// caller first authorizes the brand through userClient() (RLS on brands)
// and checks the flag; only then does it read or write with serviceClient().
//
// The flag is checked against the SIGNED-IN user's email. Being a shared
// member of a flagged owner's account is not enough on its own.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  GSC_SNAPSHOTS_KEPT,
  GscClient,
  GscError,
  decryptToken,
  isGoogleSearchEnabled,
  gscTokenKey,
  googleOAuthConfig,
  syncGscConnection,
  tokenSource,
  type GscConnectionRow,
  type GscSite,
  type GscSnapshot,
  type GscStore,
  type RankComparisons,
  type SyncResult,
} from "@openllmrank/shared/gsc";
import { reportLinkSecret } from "@openllmrank/shared/report-token";
import { serviceClient, userClient } from "./supabase-server";
import { buildGoogleBrief, type GoogleChatData } from "./google-chat";

export type GscConnection = {
  id: string;
  brand_id: string;
  user_id: string;
  google_email: string | null;
  site_url: string | null;
  status: "pending_property" | "active" | "reconnect" | "api_disabled" | "error";
  last_synced_at: string | null;
  last_sync_error: string | null;
  sync_started_at: string | null;
};

const CONNECTION_COLUMNS =
  "id,brand_id,user_id,google_email,site_url,status,last_synced_at,last_sync_error,sync_started_at";

/** The signed-in user, and whether the Google Search beta is on for them. */
export async function googleSearchAccess(supabase?: SupabaseClient): Promise<{
  userId: string | null;
  email: string | null;
  enabled: boolean;
}> {
  const client = supabase ?? (await userClient());
  const {
    data: { user },
  } = await client.auth.getUser();
  const email = user?.email ?? null;
  // Only a confirmed address counts: otherwise anyone could sign up as an
  // allowlisted email that hasn't registered yet and get the beta.
  const confirmed = Boolean(user?.email_confirmed_at);
  return { userId: user?.id ?? null, email, enabled: confirmed && isGoogleSearchEnabled(email) };
}

/** True when Google sign-in and token encryption are configured. */
export function googleSearchConfigured(origin: string): boolean {
  if (!googleOAuthConfig(origin)) return false;
  try {
    gscTokenKey();
    return true;
  } catch {
    return false;
  }
}

/** httpOnly cookie carrying the OAuth nonce between connect and callback. */
export const OAUTH_NONCE_COOKIE = "gsc_oauth_nonce";

/** HMAC secret for the OAuth state parameter. */
export function oauthStateSecret(): string {
  return `${reportLinkSecret()}:gsc-oauth-state`;
}

/** The public origin used for the OAuth redirect URI. */
export function siteOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_ORIGIN;
  if (configured) return configured.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") throw new Error("NEXT_PUBLIC_SITE_ORIGIN is required in production");
  return new URL(req.url).origin;
}

/** Brand row if the signed-in user can read it (owner or shared member). */
export async function authorizedBrand(supabase: SupabaseClient, brandId: string) {
  const { data } = await supabase
    .from("brands")
    .select("id,user_id,name,website,archived_at")
    .eq("id", brandId)
    .is("archived_at", null)
    .maybeSingle();
  return (data as { id: string; user_id: string; name: string; website: string | null } | null) ?? null;
}

/** Call only after authorizedBrand() and the flag check. Never returns the token. */
export async function getConnection(brandId: string): Promise<GscConnection | null> {
  const { data } = await serviceClient().from("gsc_connections").select(CONNECTION_COLUMNS).eq("brand_id", brandId).maybeSingle();
  return (data as GscConnection | null) ?? null;
}

/**
 * Latest snapshot for the brand's CURRENT property. Call only after
 * authorizedBrand() and the flag check. A snapshot with no live connection,
 * or from a property the brand no longer uses, is never shown (it can be
 * left behind by a sync that finished during a disconnect or reconnect).
 */
export async function getLatestSnapshot(brandId: string): Promise<{ snapshot: GscSnapshot; synced_at: string } | null> {
  const conn = await getConnection(brandId);
  if (!conn?.site_url || conn.status === "pending_property") return null;
  const { data } = await serviceClient()
    .from("gsc_snapshots")
    .select("data,synced_at")
    .eq("brand_id", brandId)
    .eq("site_url", conn.site_url)
    .order("synced_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const row = data as { data: GscSnapshot; synced_at: string };
  if (row.data?.version !== 1) return null;
  return { snapshot: row.data, synced_at: row.synced_at };
}

/** A sync that started this recently is treated as still running. */
export const SYNC_LOCK_MS = 5 * 60_000;

/**
 * Atomically claim the sync lock. Returns false when another sync holds it,
 * so two quick "Sync now" clicks can't both hit Google.
 */
export async function claimSyncLock(connectionId: string): Promise<boolean> {
  const staleBefore = new Date(Date.now() - SYNC_LOCK_MS).toISOString();
  const { data, error } = await serviceClient()
    .from("gsc_connections")
    .update({ sync_started_at: new Date().toISOString() })
    .eq("id", connectionId)
    .or(`sync_started_at.is.null,sync_started_at.lt.${staleBefore}`)
    .select("id");
  if (error) throw new Error(`sync lock: ${error.message}`);
  return (data ?? []).length > 0;
}

// ── Service-role operations (call only after authorizedBrand) ─────────────

async function loadConnectionWithToken(brandId: string): Promise<GscConnectionRow | null> {
  const { data } = await serviceClient()
    .from("gsc_connections")
    .select("id,brand_id,user_id,site_url,refresh_token_enc,status")
    .eq("brand_id", brandId)
    .maybeSingle();
  return (data as GscConnectionRow | null) ?? null;
}

function oauthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new GscError("invalid", "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set.");
  return { clientId, clientSecret };
}

/** Properties the connected Google account can read. */
export async function listSitesForBrand(brandId: string): Promise<GscSite[]> {
  const conn = await loadConnectionWithToken(brandId);
  if (!conn) return [];
  const client = new GscClient({
    getAccessToken: tokenSource({ refreshTokenEnc: conn.refresh_token_enc, key: gscTokenKey(), ...oauthCredentials() }),
  });
  return client.listSites();
}

/**
 * Writes are conditional on the connection still being the one the sync
 * started with (same id, property and token). A disconnect or reconnect
 * mid-sync therefore wins; the late sync becomes a no-op.
 */
export function supabaseGscStore(service: SupabaseClient): GscStore {
  const stillCurrent = async (conn: GscConnectionRow): Promise<boolean> => {
    const { data } = await service
      .from("gsc_connections")
      .select("id")
      .eq("id", conn.id)
      .eq("site_url", conn.site_url ?? "")
      .eq("refresh_token_enc", conn.refresh_token_enc)
      .maybeSingle();
    return Boolean(data);
  };
  return {
    async saveSnapshot({ conn, snapshot }) {
      if (!(await stillCurrent(conn))) return;
      const { error } = await service.from("gsc_snapshots").insert({
        brand_id: conn.brand_id,
        user_id: conn.user_id,
        site_url: snapshot.siteUrl,
        window_end: snapshot.window.current.end,
        data: snapshot,
      });
      if (error) throw new Error(`gsc_snapshots insert: ${error.message}`);
      const { data: old } = await service
        .from("gsc_snapshots")
        .select("id")
        .eq("brand_id", conn.brand_id)
        .order("synced_at", { ascending: false })
        .range(GSC_SNAPSHOTS_KEPT, GSC_SNAPSHOTS_KEPT + 100);
      const ids = (old ?? []).map((r: { id: string }) => r.id);
      if (ids.length > 0) await service.from("gsc_snapshots").delete().in("id", ids);
    },
    async loadBrandName(conn) {
      const { data } = await service.from("brands").select("name").eq("id", conn.brand_id).maybeSingle();
      return (data as { name?: string } | null)?.name ?? null;
    },
    async loadRankComparisons(conn) {
      const { data } = await service
        .from("gsc_snapshots")
        .select("comparisons:data->rankComparisons")
        .eq("brand_id", conn.brand_id)
        .order("synced_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return ((data as { comparisons?: RankComparisons | null } | null)?.comparisons ?? null) as RankComparisons | null;
    },
    async updateConnection(conn, patch) {
      const { error } = await service
        .from("gsc_connections")
        .update(patch)
        .eq("id", conn.id)
        .eq("site_url", conn.site_url ?? "")
        .eq("refresh_token_enc", conn.refresh_token_enc);
      if (error) throw new Error(`gsc_connections update: ${error.message}`);
    },
  };
}

/** Run a sync now, for "Sync now" and right after a property is chosen. */
export async function syncBrandNow(brandId: string): Promise<SyncResult> {
  const conn = await loadConnectionWithToken(brandId);
  if (!conn) return { ok: false, status: "active", error: "Search Console is not connected." };
  return syncGscConnection({
    conn,
    store: supabaseGscStore(serviceClient()),
    key: gscTokenKey(),
    ...oauthCredentials(),
  });
}

export async function disconnectBrand(brandId: string): Promise<void> {
  const service = serviceClient();
  const conn = await loadConnectionWithToken(brandId);
  // Connection first, so an in-flight sync's conditional writes become no-ops,
  // then the snapshots: Google data we promised to delete with the grant.
  await service.from("gsc_connections").delete().eq("brand_id", brandId);
  await service.from("gsc_snapshots").delete().eq("brand_id", brandId);
  if (conn) await revokeAtGoogle(conn.refresh_token_enc);
}

/** Best effort: also end the grant on Google's side, not just forget it here. */
export async function revokeAtGoogle(refreshTokenEnc: string): Promise<void> {
  try {
    const token = decryptToken(refreshTokenEnc, gscTokenKey());
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.warn("[google] revoke failed", (e as Error).message);
  }
}

/** Same-origin guard for state-changing POST/DELETE routes. */
export function crossSite(req: Request): boolean {
  const origin = req.headers.get("origin");
  return Boolean(origin && origin !== new URL(req.url).origin);
}

/**
 * Google data for the chat, or null. Callers must already have authorized
 * the brand and checked the flag for the signed-in reader.
 */
export async function loadGoogleChatData(args: {
  brandId: string;
  brandName: string;
  trackedQuestions: import("@openllmrank/shared/gsc").TrackedQuestion[];
}): Promise<GoogleChatData | null> {
  const latest = await getLatestSnapshot(args.brandId);
  if (!latest) return null;
  return {
    snapshot: latest.snapshot,
    brief: buildGoogleBrief({ snapshot: latest.snapshot, brandName: args.brandName, trackedQuestions: args.trackedQuestions }),
  };
}
