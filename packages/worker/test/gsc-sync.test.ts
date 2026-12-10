// Google Search Console sync (beta) against local Supabase.
//
// Everything runs inside ONE transaction that is rolled back at the end, and
// migration 0018 is applied inside it when the local database doesn't have
// it yet. So the test proves the SQL works without leaving tables or rows
// behind in a developer's database. Skips when Postgres is unreachable.

import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { encryptToken, type GscSnapshot } from "@openllmrank/shared/gsc";
import { bunSqlGscStore, findDueConnections, flaggedForSync, type DueConnection } from "../src/gsc-sync";

const PG_URL = `postgresql://postgres:postgres@${process.env.SUPABASE_TEST_HOST ?? "127.0.0.1"}:${process.env.SUPABASE_TEST_PORT ?? "54332"}/postgres`;

async function reachable(): Promise<boolean> {
  try {
    const probe = new SQL(PG_URL);
    await probe`select 1 from public.brands limit 1`;
    await probe.end();
    return true;
  } catch {
    return false;
  }
}

const canRun = await reachable();
const describePg = canRun ? describe : describe.skip;
if (!canRun) console.warn(`[gsc-sync.test] Skipping: cannot reach ${PG_URL}.`);

class Rollback extends Error {}

function snapshot(end: string): GscSnapshot {
  return {
    version: 1,
    siteUrl: "sc-domain:example.com",
    fetchedAt: new Date().toISOString(),
    window: { current: { start: "2026-11-10", end }, previous: { start: "2026-10-13", end: "2026-11-09" }, days: 28 },
    daily: [],
    dailyAi: null,
    totals: { current: { clicks: 1, impressions: 2, ctr: 0.5, position: 3 }, previous: { clicks: 0, impressions: 0, ctr: 0, position: null } },
    aiTotals: null,
    branded: null,
    queries: { current: [], previous: [], currentComplete: true, previousComplete: true },
    pages: { current: [], previous: [], currentComplete: true, previousComplete: true },
    queryPages: [],
    aiPages: null,
    emerging: [],
    warnings: [],
  };
}

test("flag gate keeps only beta owners or connectors", () => {
  const row = (owner: string | null, connector: string | null) =>
    ({ id: "x", brand_id: "b", user_id: "u", site_url: "s", refresh_token_enc: "t", status: "active", owner_email: owner, connector_email: connector }) as DueConnection;
  const env = { GOOGLE_SEARCH_BETA_EMAILS: "beta@x.com" };
  expect(flaggedForSync([row("beta@x.com", null), row("a@x.com", "beta@x.com"), row("a@x.com", "c@x.com")], env)).toHaveLength(2);
  expect(flaggedForSync([row("mark@stepracers.com", null)], {})).toHaveLength(1);
});

describePg("gsc sync SQL", () => {
  test("finds due connections, stores snapshots, prunes, and patches status", async () => {
    const sql = new SQL(PG_URL);
    try {
      await sql.begin(async (tx) => {
        const exists = (await tx`select to_regclass('public.gsc_connections') as t`) as unknown as { t: string | null }[];
        if (!exists[0]?.t) {
          const migration = readFileSync(join(import.meta.dir, "../../../supabase/migrations/0018_google_search_console.sql"), "utf8");
          await tx.unsafe(migration);
        }
        const u = (await tx`
          insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
          values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                  ${`gsc-${crypto.randomUUID()}@example.com`}, '$2a$10$fake', now(), now(), now(), '', '', '', '', '', '', '', '')
          returning id
        `) as unknown as { id: string }[];
        const userId = u[0]!.id;
        const b = (await tx`insert into public.brands (user_id, name) values (${userId}, 'GscCo') returning id`) as unknown as { id: string }[];
        const brandId = b[0]!.id;
        const token = encryptToken("refresh", randomBytes(32));
        const c = (await tx`
          insert into public.gsc_connections (brand_id, user_id, connected_by, site_url, refresh_token_enc, status)
          values (${brandId}, ${userId}, ${userId}, 'sc-domain:example.com', ${token}, 'active')
          returning id
        `) as unknown as { id: string }[];
        const connId = c[0]!.id;

        // Not on the beta list -> never due, even though it was never synced.
        expect((await findDueConnections(tx as unknown as SQL, new Date(), { GOOGLE_SEARCH_BETA_EMAILS: "someone@else.com" })).some((d) => d.id === connId)).toBe(false);
        // Open to all ("*") -> due for any confirmed owner.
        expect((await findDueConnections(tx as unknown as SQL, new Date(), { GOOGLE_SEARCH_BETA_EMAILS: "*" })).some((d) => d.id === connId)).toBe(true);
        // Never synced and on the beta list -> due.
        const ownerEmail = ((await tx`select email from auth.users where id = ${userId}`) as unknown as { email: string }[])[0]!.email;
        const betaEnv = { GOOGLE_SEARCH_BETA_EMAILS: ownerEmail.toUpperCase() };
        const due = await findDueConnections(tx as unknown as SQL, new Date(), betaEnv);
        const mine = due.find((d) => d.id === connId);
        expect(mine?.refresh_token_enc).toBe(token);
        expect(mine?.owner_email).toContain("@example.com");

        // Store more snapshots than we keep; jsonb must round-trip as an object.
        const store = bunSqlGscStore(tx as unknown as SQL);
        const conn = { id: connId, brand_id: brandId, user_id: userId, site_url: "sc-domain:example.com", refresh_token_enc: token, status: "active" };
        for (let i = 0; i < 10; i++) await store.saveSnapshot({ conn, snapshot: snapshot("2026-12-07") });
        const snaps = (await tx`select data from public.gsc_snapshots where brand_id = ${brandId}`) as unknown as { data: GscSnapshot }[];
        expect(snaps).toHaveLength(8);
        expect(typeof snaps[0]!.data).toBe("object");
        expect(snaps[0]!.data.totals.current.clicks).toBe(1);

        // Patch semantics: absent keys are left alone, explicit nulls clear.
        await store.updateConnection(conn, { sync_started_at: new Date().toISOString(), last_sync_error: "boom" });
        await store.updateConnection(conn, { status: "active", last_synced_at: new Date().toISOString(), sync_started_at: null });
        const after = (await tx`select status, last_synced_at, last_sync_error, sync_started_at from public.gsc_connections where id = ${connId}`) as unknown as {
          status: string; last_synced_at: Date | null; last_sync_error: string | null; sync_started_at: Date | null;
        }[];
        expect(after[0]).toMatchObject({ status: "active", last_sync_error: "boom", sync_started_at: null });
        expect(after[0]!.last_synced_at).not.toBeNull();

        // Freshly synced -> no longer due.
        expect((await findDueConnections(tx as unknown as SQL, new Date(), betaEnv)).some((d) => d.id === connId)).toBe(false);

        // A reconnect (new token) mid-sync: the late sync's writes are no-ops.
        await tx`update public.gsc_connections set refresh_token_enc = 'v1.new.token.x', last_sync_error = null where id = ${connId}`;
        await store.saveSnapshot({ conn, snapshot: snapshot("2026-12-08") });
        await store.updateConnection(conn, { last_sync_error: "stale sync" });
        const late = (await tx`select count(*)::int as n from public.gsc_snapshots where brand_id = ${brandId} and window_end = '2026-12-08'`) as unknown as { n: number }[];
        expect(late[0]!.n).toBe(0);
        const err = (await tx`select last_sync_error from public.gsc_connections where id = ${connId}`) as unknown as { last_sync_error: string | null }[];
        expect(err[0]!.last_sync_error).toBeNull();

        // The browser role can't read either table at all (the flag lives in code).
        await tx`savepoint before_role`;
        await tx`set local role authenticated`;
        for (const table of ["gsc_connections", "gsc_snapshots"]) {
          await tx`savepoint probe`;
          let denied = false;
          try {
            await tx.unsafe(`select 1 from public.${table} limit 1`);
          } catch {
            denied = true;
          }
          await tx`rollback to savepoint probe`;
          expect(denied).toBe(true);
        }
        throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    } finally {
      await sql.end();
    }
  });
});
