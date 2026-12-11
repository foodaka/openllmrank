// Nightly Google Search Console sync (beta, google_search flag).
//
// Every GSC_POLL_MS the loop looks for connected brands whose last sync is
// older than GSC_SYNC_INTERVAL_MS (20h), and syncs a few of them through the
// same shared code path as the web's "Sync now"
// (@openllmrank/shared/gsc syncGscConnection).
//
// Flag: a connection is synced only when the account owner or the person
// who connected it is on the google_search beta list. Missing Google
// credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GSC_TOKEN_KEY)
// turn the loop into a no-op rather than an error.

import type { SQL } from "bun";
import {
  GSC_SNAPSHOTS_KEPT,
  GSC_SYNC_INTERVAL_MS,
  googleSearchBetaEmails,
  googleSearchOpenToAll,
  gscTokenKey,
  isGoogleSearchEnabled,
  syncGscConnection,
  type GscConnectionRow,
  type GscStore,
  type RankComparisons,
} from "@openllmrank/shared/gsc";
import { db } from "./db";
import { alert } from "./alerts";

const GSC_POLL_MS = 10 * 60_000;
const BATCH = 3;
/** A sync that started longer ago than this is assumed dead. */
const STALE_SYNC_MS = 10 * 60_000;

export type DueConnection = GscConnectionRow & { owner_email: string | null; connector_email: string | null };

/**
 * Due connections whose owner or connector is on the beta list. The list is
 * applied in SQL (not after a LIMIT), so unflagged connections at the front
 * of the queue can't starve flagged ones.
 */
export async function findDueConnections(sql: SQL, now = new Date(), env: Record<string, string | undefined> = process.env): Promise<DueConnection[]> {
  const open = googleSearchOpenToAll(env);
  const beta = googleSearchBetaEmails(env);
  if (!open && beta.length === 0) return [];
  const syncedBefore = new Date(now.getTime() - GSC_SYNC_INTERVAL_MS).toISOString();
  const startedBefore = new Date(now.getTime() - STALE_SYNC_MS).toISOString();
  const rows = (await sql`
    select c.id, c.brand_id, c.user_id, c.site_url, c.refresh_token_enc, c.status,
           owner.email as owner_email, connector.email as connector_email
    from public.gsc_connections c
    join auth.users owner on owner.id = c.user_id
    left join auth.users connector on connector.id = c.connected_by
    join public.brands b on b.id = c.brand_id and b.archived_at is null
    where c.status = 'active'
      and c.site_url is not null
      and (c.last_synced_at is null or c.last_synced_at < ${syncedBefore}::timestamptz)
      and (c.sync_started_at is null or c.sync_started_at < ${startedBefore}::timestamptz)
      and (
        (owner.email_confirmed_at is not null and (${open} or lower(owner.email) = any(${beta}::text[])))
        or (connector.email_confirmed_at is not null and (${open} or lower(connector.email) = any(${beta}::text[])))
      )
    order by c.last_synced_at asc nulls first
    limit 50
  `) as DueConnection[];
  return rows;
}

/** Beta gate re-checked in code (defense in depth; the SQL already filters). */
export function flaggedForSync(rows: DueConnection[], env: Record<string, string | undefined> = process.env): DueConnection[] {
  return rows.filter((r) => isGoogleSearchEnabled(r.owner_email, env) || isGoogleSearchEnabled(r.connector_email, env));
}

export function bunSqlGscStore(sql: SQL): GscStore {
  return {
    async loadBrandName(conn) {
      const rows = (await sql`select name from public.brands where id = ${conn.brand_id} limit 1`) as { name: string }[];
      return rows[0]?.name ?? null;
    },
    async loadRankComparisons(conn) {
      const rows = (await sql`
        select data->'rankComparisons' as comparisons from public.gsc_snapshots
        where brand_id = ${conn.brand_id} order by synced_at desc limit 1
      `) as { comparisons: RankComparisons | null }[];
      return rows[0]?.comparisons ?? null;
    },
    // Both writes only land while the connection is still the one this sync
    // started with (same id, property and token): a disconnect or reconnect
    // mid-sync wins, and the late sync becomes a no-op.
    async saveSnapshot({ conn, snapshot }) {
      await sql`
        insert into public.gsc_snapshots (brand_id, user_id, site_url, window_end, data)
        select ${conn.brand_id}, ${conn.user_id}, ${snapshot.siteUrl}, ${snapshot.window.current.end}::date,
               ${snapshot as unknown as Record<string, unknown>}
        where exists (
          select 1 from public.gsc_connections
          where id = ${conn.id} and site_url = ${conn.site_url} and refresh_token_enc = ${conn.refresh_token_enc}
        )
      `;
      await sql`
        delete from public.gsc_snapshots
        where brand_id = ${conn.brand_id}
          and id not in (
            select id from public.gsc_snapshots where brand_id = ${conn.brand_id}
            order by synced_at desc limit ${GSC_SNAPSHOTS_KEPT}
          )
      `;
    },
    async updateConnection(conn, patch) {
      const has = (k: keyof typeof patch) => Object.prototype.hasOwnProperty.call(patch, k);
      await sql`
        update public.gsc_connections set
          status = coalesce(${patch.status ?? null}, status),
          last_synced_at = case when ${has("last_synced_at")} then ${patch.last_synced_at ?? null}::timestamptz else last_synced_at end,
          last_sync_error = case when ${has("last_sync_error")} then ${patch.last_sync_error ?? null} else last_sync_error end,
          sync_started_at = case when ${has("sync_started_at")} then ${patch.sync_started_at ?? null}::timestamptz else sync_started_at end
        where id = ${conn.id} and site_url = ${conn.site_url} and refresh_token_enc = ${conn.refresh_token_enc}
      `;
    },
  };
}

function credentials(): { key: Buffer; clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || !process.env.GSC_TOKEN_KEY) return null;
  return { key: gscTokenKey(), clientId, clientSecret };
}

export async function gscSyncTick(sql: SQL): Promise<{ synced: number; failed: number }> {
  const creds = credentials();
  if (!creds) return { synced: 0, failed: 0 };
  const due = flaggedForSync(await findDueConnections(sql)).slice(0, BATCH);
  let synced = 0;
  let failed = 0;
  for (const conn of due) {
    const result = await syncGscConnection({ conn, store: bunSqlGscStore(sql), ...creds });
    if (result.ok) {
      synced++;
      console.log(`[gsc] synced brand=${conn.brand_id}`);
    } else {
      failed++;
      if (result.status !== "active") {
        await alert("warn", "gsc connection needs attention", { brand_id: conn.brand_id, status: result.status });
      } else {
        console.warn(`[gsc] sync failed brand=${conn.brand_id}: ${result.error}`);
      }
    }
  }
  return { synced, failed };
}

export function startGscSyncLoop(): { stop: () => Promise<void> } {
  let stopped = false;
  let wake: (() => void) | null = null;
  const done = (async () => {
    while (!stopped) {
      try {
        await gscSyncTick(db());
      } catch (e) {
        await alert("error", "gsc sync tick failed", { message: (e as Error).message });
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
        setTimeout(resolve, GSC_POLL_MS);
      });
    }
  })();
  return {
    stop: async () => {
      stopped = true;
      wake?.();
      await done;
    },
  };
}
