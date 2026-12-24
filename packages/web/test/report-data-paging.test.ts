// PostgREST caps every response at max_rows (1000) without an error, so a
// loader that does not page silently drops rows. These tests pin down the
// paging helper and run loadReportData against a real run with more than 1000
// citation rows. The integration part skips when local Supabase is down.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { createClient } from "@supabase/supabase-js";
import { fetchAllRows } from "../lib/fetch-all-rows";
import { loadReportData } from "../lib/report-data";

describe("fetchAllRows", () => {
  test("keeps asking until a short page comes back", async () => {
    const source = Array.from({ length: 2345 }, (_, i) => i);
    const asked: Array<[number, number]> = [];
    const { data, error } = await fetchAllRows<number>(async (from, to) => {
      asked.push([from, to]);
      return { data: source.slice(from, to + 1), error: null };
    });
    expect(error).toBeNull();
    expect(data).toEqual(source);
    expect(asked).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  test("an exact multiple of the page size costs one empty page", async () => {
    const source = Array.from({ length: 2000 }, (_, i) => i);
    let pages = 0;
    const { data } = await fetchAllRows<number>(async (from, to) => {
      pages += 1;
      return { data: source.slice(from, to + 1), error: null };
    });
    expect(data.length).toBe(2000);
    expect(pages).toBe(3);
  });

  test("stops and reports the first error", async () => {
    const { data, error } = await fetchAllRows<number>(async (from) =>
      from === 0
        ? { data: Array.from({ length: 1000 }, () => 1), error: null }
        : { data: null, error: { message: "boom" } },
    );
    expect(error?.message).toBe("boom");
    expect(data.length).toBe(1000);
  });
});

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54331";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PG_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54332/postgres";

async function pgReachable(): Promise<boolean> {
  try {
    const probe = new SQL(PG_URL);
    await probe`select 1 from public.citations limit 1`;
    await probe.end();
    return true;
  } catch {
    return false;
  }
}

const enabled = Boolean(SERVICE_KEY && (await pgReachable()));
const describePg = enabled ? describe : describe.skip;
if (!enabled) console.warn("[report-data-paging.test] Skipping: local Supabase is required.");

const CALLS = 60;
const RIVAL_CITATIONS_PER_CALL = 20; // 1,200 rows before AskCo's own
const BRAND_CALLS = 30;

describePg("loadReportData on a run with more than 1000 citations", () => {
  let sql: SQL;
  const admin = enabled
    ? createClient(SUPABASE_URL, SERVICE_KEY!, { auth: { persistSession: false } })
    : null;
  let userId = "";
  let job: { id: string; user_id: string; config_jsonb: unknown; cli_run_id: string };

  beforeAll(async () => {
    sql = new SQL(PG_URL);
    const { data, error } = await admin!.auth.admin.createUser({
      email: `paging-${crypto.randomUUID()}@example.com`,
      password: "paging-test-password-1",
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error("no user");
    userId = data.user.id;

    const config = {
      brand: { name: "AskCo", aliases: [] },
      competitors: [{ name: "RivalCo", aliases: [] }],
      prompts: ["best tool for paging tests"],
      providers: [{ id: "openai", model: "gpt-5.4-mini" }],
      samples_per_prompt: 3,
      concurrency_per_provider: 4,
    };
    const [brand] = (await sql`
      insert into public.brands (user_id, name) values (${userId}, 'AskCo') returning id
    `) as Array<{ id: string }>;
    const cliRunId = "run_" + crypto.randomUUID();
    const [jobRow] = (await sql`
      insert into public.jobs (user_id, brand_id, status, config_jsonb, amount_cents, email_to,
                               cli_run_id, succeeded_at, succeeded_count, failed_count)
      values (${userId}, ${brand!.id}, 'completed', ${config}, 0, 'paging@example.com',
              ${cliRunId}, now(), ${CALLS}, 0)
      returning id
    `) as Array<{ id: string }>;
    job = { id: jobRow!.id, user_id: userId, config_jsonb: config, cli_run_id: cliRunId };
    const [run] = (await sql`
      insert into public.runs (user_id, brand_id, job_id, cli_run_id, started_at, finished_at, config_hash)
      values (${userId}, ${brand!.id}, ${job.id}, ${cliRunId}, now(), now(), 'paging-hash')
      returning id
    `) as Array<{ id: string }>;
    const promptId = `paging_${crypto.randomUUID().slice(0, 8)}`;
    await sql`
      insert into public.prompts (prompt_id, user_id, prompt_text, model, provider, config_blob)
      values (${promptId}, ${userId}, 'best tool for paging tests', 'gpt-5.4-mini', 'openai', '{}')
    `;
    const calls = Array.from({ length: CALLS }, (_, i) => ({
      run_id: run!.id,
      user_id: userId,
      brand_id: brand!.id,
      prompt_id: promptId,
      sample_index: i,
      ts: new Date().toISOString(),
      response_text: i < BRAND_CALLS ? "RivalCo and AskCo." : "RivalCo.",
    }));
    const callRows = (await sql`insert into public.calls ${sql(calls)} returning id, sample_index`) as Array<{
      id: string;
      sample_index: number;
    }>;
    const citations: Array<Record<string, string>> = [];
    for (const call of callRows) {
      for (let k = 0; k < RIVAL_CITATIONS_PER_CALL; k += 1) {
        citations.push({ call_id: call.id, run_id: run!.id, user_id: userId, brand_id: brand!.id, brand: "RivalCo", matched_text: "RivalCo", kind: "name" });
      }
    }
    for (const call of callRows) {
      if (call.sample_index < BRAND_CALLS) {
        citations.push({ call_id: call.id, run_id: run!.id, user_id: userId, brand_id: brand!.id, brand: "AskCo", matched_text: "AskCo", kind: "name" });
      }
    }
    await sql`insert into public.citations ${sql(citations)}`;
  });

  afterAll(async () => {
    if (userId) await admin!.auth.admin.deleteUser(userId);
    await sql?.end();
  });

  test("loads every citation row and computes the true rate", async () => {
    const data = await loadReportData(admin as never, job);
    expect(data.callRows.length).toBe(CALLS);
    expect(data.citationRows.length).toBe(CALLS * RIVAL_CITATIONS_PER_CALL + BRAND_CALLS);
    const own = data.rates.find((r) => r.brand === "AskCo");
    expect(own?.samples_with_citation).toBe(BRAND_CALLS);
    expect(own?.rate).toBeCloseTo(BRAND_CALLS / CALLS, 5);
  });
});
