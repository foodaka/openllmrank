// Sync one brand's Search Console connection into a stored snapshot.
//
// Storage is injected so the web app (supabase-js) and the worker
// (postgres.js) share this exact path. The result maps Google failures onto
// the connection status the UI understands:
//
//   auth          -> "reconnect"     (grant revoked/expired, or box unticked)
//   api_disabled  -> "api_disabled"  (setup problem; do NOT ask to reconnect)
//   anything else -> stays "active", last_sync_error records it, retried later

import { GscClient, GscError } from "./client";
import { decryptToken } from "./crypto";
import { compareQueries, dataforseoSerpProvider, type RankComparisons, type SerpProvider } from "./compare";
import { comparisonTargets, pageCheckTargets } from "./insights";
import { refreshAccessToken } from "./oauth";
import { checkPages, type PageChecks } from "./page-check";
import { fetchGscSnapshot, type GscSnapshot } from "./snapshot";

export type GscConnectionRow = {
  id: string;
  /** Always set here: a connection still waiting for its brand is never synced. */
  brand_id: string;
  user_id: string;
  site_url: string | null;
  refresh_token_enc: string;
  status: string;
};

/**
 * Implementations must make both writes conditional on the connection still
 * matching `conn` (same id, site_url and refresh_token_enc), so a disconnect
 * or reconnect during a sync can't be undone by the sync finishing late.
 */
export type GscStore = {
  saveSnapshot(args: { conn: GscConnectionRow; snapshot: GscSnapshot }): Promise<void>;
  updateConnection(
    conn: GscConnectionRow,
    patch: { status?: string; last_synced_at?: string; last_sync_error?: string | null; sync_started_at?: string | null },
  ): Promise<void>;
  /** Ranking comparisons from the brand's latest stored snapshot, so they can be reused for a week. */
  loadRankComparisons?(conn: GscConnectionRow): Promise<RankComparisons | null>;
  /** The brand's name: keeps branded searches out of the checks and is looked for in the pages ranking above. */
  loadBrandName?(conn: GscConnectionRow): Promise<string | null>;
};

export type SyncResult =
  | { ok: true; snapshot: GscSnapshot }
  | { ok: false; status: "reconnect" | "api_disabled" | "active"; error: string };

/** Snapshots kept per brand; older ones are pruned by the store. */
export const GSC_SNAPSHOTS_KEPT = 8;
/** Minimum time between automatic syncs. */
export const GSC_SYNC_INTERVAL_MS = 20 * 60 * 60 * 1000;

/** An access-token source that refreshes once and reuses it for the whole sync. */
export function tokenSource(args: {
  refreshTokenEnc: string;
  key: Buffer;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): () => Promise<string> {
  let cached: { token: string; expiresAt: number } | null = null;
  let inflight: Promise<string> | null = null;
  return async () => {
    if (cached && cached.expiresAt - 5_000 > Date.now()) return cached.token;
    inflight ??= (async () => {
      const refresh = decryptToken(args.refreshTokenEnc, args.key);
      const res = await refreshAccessToken({ clientId: args.clientId, clientSecret: args.clientSecret }, refresh, args.fetchImpl);
      cached = { token: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 };
      return res.access_token;
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}

export async function syncGscConnection(args: {
  conn: GscConnectionRow;
  store: GscStore;
  key: Buffer;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  /**
   * Fetches the live pages the insights are about. Defaults to checkPages();
   * pass null to skip (tests that fake the Google API).
   */
  pageChecker?: ((snapshot: GscSnapshot, targets: string[]) => Promise<PageChecks | null>) | null;
  /**
   * Google results for the ranking comparison. Defaults to DataForSEO when
   * its credentials are set; pass null to skip.
   */
  serp?: SerpProvider | null;
  now?: Date;
}): Promise<SyncResult> {
  const { conn, store } = args;
  if (!conn.site_url) return { ok: false, status: "active", error: "No Search Console property selected yet." };

  const startedAt = (args.now ?? new Date()).toISOString();
  await store.updateConnection(conn, { sync_started_at: startedAt });
  const client = new GscClient({
    getAccessToken: tokenSource({
      refreshTokenEnc: conn.refresh_token_enc,
      key: args.key,
      clientId: args.clientId,
      clientSecret: args.clientSecret,
      fetchImpl: args.fetchImpl,
    }),
    fetchImpl: args.fetchImpl,
  });

  try {
    const snapshot = await fetchGscSnapshot({ client, siteUrl: conn.site_url, now: args.now });
    // What the customer is told about an incomplete import is only about
    // their Search Console data. Problems with the extra checks below are
    // kept in the snapshot's warnings and never shown as a failed import.
    const importWarnings = [...snapshot.warnings];
    // Best effort: the Search Console data is worth storing even when the
    // customer's site can't be fetched.
    let brandName = "";
    try {
      brandName = (await store.loadBrandName?.(conn)) ?? "";
    } catch {
      // the checks run without it
    }
    const checker = args.pageChecker === undefined ? (s: GscSnapshot, targets: string[]) => checkPages({ snapshot: s, targets }) : args.pageChecker;
    if (checker) {
      try {
        snapshot.pageChecks = await checker(snapshot, pageCheckTargets(snapshot, brandName));
      } catch (e) {
        snapshot.warnings.push(`page checks: ${(e as Error).message}`);
      }
    }
    const serp = args.serp === undefined ? dataforseoSerpProvider() : args.serp;
    const toCompare = comparisonTargets(snapshot, brandName);
    if (serp && toCompare.length > 0) {
      try {
        const previous = (await store.loadRankComparisons?.(conn)) ?? null;
        const r = await compareQueries({ items: toCompare, siteUrl: snapshot.siteUrl, serp, previous, country: snapshot.topCountry, brandName, now: args.now });
        snapshot.rankComparisons = r.comparisons;
        snapshot.warnings.push(...r.warnings);
      } catch (e) {
        snapshot.warnings.push(`ranking comparison: ${(e as Error).message}`);
      }
    }
    await store.saveSnapshot({ conn, snapshot });
    await store.updateConnection(conn, {
      status: "active",
      last_synced_at: new Date().toISOString(),
      last_sync_error: importWarnings.length > 0 ? `Partial: ${importWarnings.join("; ").slice(0, 500)}` : null,
      sync_started_at: null,
    });
    return { ok: true, snapshot };
  } catch (e) {
    const err = e instanceof GscError ? e : new GscError("upstream", (e as Error).message);
    const status = err.kind === "auth" ? "reconnect" : err.kind === "api_disabled" ? "api_disabled" : "active";
    await store.updateConnection(conn, {
      status,
      last_sync_error: err.message.slice(0, 500),
      sync_started_at: null,
    });
    return { ok: false, status, error: err.message };
  }
}
