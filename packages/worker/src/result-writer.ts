// Read the CLI's SQLite output and bulk-insert results into Postgres.
//
// The CLI writes:
//   - 1 row in runs        (run_id, started_at, finished_at, config_hash)
//   - N rows in prompts    (prompt_id PK, prompt_text, model, provider, config_blob)
//   - N rows in calls      (run_id, prompt_id, sample_index, response_text, ...)
//   - M rows in citations  (run_id, prompt_id, sample_index, brand, matched_text, kind)
//
// We translate to Postgres:
//   - public.runs        (id uuid, job_id, user_id, brand_id, cli_run_id, ...)
//   - public.prompts     (prompt_id, user_id composite PK)
//   - public.calls       (id uuid, run_id uuid FK, user_id, brand_id, prompt_id, sample_index, ...)
//   - public.citations   (id uuid, call_id uuid FK, run_id, user_id, brand_id, brand, ...)
//
// Bulk-insert via Postgres array-insert syntax in ONE transaction per
// table (Issue 4.1 of /plan-eng-review). ~3 round-trips per job instead
// of one per row.

import { Database } from "bun:sqlite";
import type { SQL } from "bun";
import { writeRunMetrics } from "./run-metrics";

type SqliteRunRow = {
  run_id: string;
  started_at: string;
  finished_at: string | null;
  config_hash: string;
};

type SqlitePromptRow = {
  prompt_id: string;
  prompt_text: string;
  model: string;
  provider: string;
  config_blob: string;
};

type SqliteCallRow = {
  run_id: string;
  prompt_id: string;
  sample_index: number;
  ts: string;
  response_text: string;
  search_results_json: string;
  search_queries_json?: string;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  error_code: string | null;
  error_message: string | null;
};

type SqliteCitationRow = {
  run_id: string;
  prompt_id: string;
  sample_index: number;
  brand: string;
  matched_text: string;
  kind: string;
};

/**
 * Copy the run + calls + citations from the CLI's SQLite output into
 * Postgres for the owning user/brand/job. Returns the Postgres `runs.id`
 * (uuid) so the caller can reference it.
 *
 * Idempotent on retry: if the same job_id is already represented (e.g.,
 * worker crashed after writing but before marking complete), it returns
 * the existing run_id. This works because (job_id, cli_run_id) is unique
 * per attempt.
 */
export async function writeRunToPostgres(
  sql: SQL,
  args: {
    sqlite_path: string;
    job_id: string;
    user_id: string;
    brand_id: string;
    cli_run_id: string;
    brand_name: string;
    competitor_names: string[];
  },
): Promise<{ run_id_pg: string }> {
  // Read the entire CLI output upfront. v1 jobs are bounded by the wizard
  // cap (max 60 calls), so in-memory is fine. Future optimization: stream.
  const sqlite = new Database(args.sqlite_path, { readonly: true });
  const runRow = sqlite
    .query<SqliteRunRow, [string]>("SELECT * FROM runs WHERE run_id = ?")
    .get(args.cli_run_id);
  if (!runRow) {
    throw new Error(
      `CLI claimed run_id=${args.cli_run_id} but no row in sqlite.runs`,
    );
  }
  const prompts = sqlite
    .query<SqlitePromptRow, []>(
      "SELECT prompt_id, prompt_text, model, provider, config_blob FROM prompts",
    )
    .all();
  const calls = sqlite
    .query<SqliteCallRow, [string]>(
      "SELECT * FROM calls WHERE run_id = ? AND error_code IS NULL",
    )
    .all(args.cli_run_id);
  const citations = sqlite
    .query<SqliteCitationRow, [string]>(
      "SELECT * FROM citations WHERE run_id = ?",
    )
    .all(args.cli_run_id);
  sqlite.close();

  return await sql.begin(async (tx) => {
    // 1. Insert run. Idempotent on (job_id, cli_run_id) thanks to the
    //    UNIQUE constraint added in migration 0003. On retry (e.g.,
    //    stale-lease reclaim after a worker crash), we hit the conflict
    //    and DO UPDATE to refresh finished_at; .returning id gives us the
    //    existing row's id, NOT a new uuid, so calls/citations FK against
    //    the same parent. Without this, retries produced duplicate
    //    runs/calls/citations triples — a P0 from /review on 2026-05-18.
    const runInsert = (await tx`
      insert into public.runs (job_id, user_id, brand_id, cli_run_id, started_at, finished_at, config_hash)
      values (${args.job_id}, ${args.user_id}, ${args.brand_id},
              ${runRow.run_id}, ${runRow.started_at}::timestamptz,
              ${runRow.finished_at}::timestamptz, ${runRow.config_hash})
      on conflict (job_id, cli_run_id) do update
        set finished_at = excluded.finished_at,
            config_hash = excluded.config_hash
      returning id
    `) as unknown as Array<{ id: string }>;
    const run_id_pg = runInsert[0]!.id;

    // On retry the calls + citations inserts below would conflict on
    // their own UNIQUE constraints. Clear them under the existing run_id
    // so the bulk inserts repopulate cleanly. This is safer than
    // ON CONFLICT DO NOTHING because partial-write recovery is the whole
    // point of the retry path.
    await tx`delete from public.citations where run_id = ${run_id_pg}`;
    await tx`delete from public.calls where run_id = ${run_id_pg}`;

    // 2. Insert prompts. Composite PK (prompt_id, user_id) means we use
    //    ON CONFLICT to ignore dupes (prompts can recur across runs for
    //    the same user — same hash).
    if (prompts.length > 0) {
      const promptValues = prompts.map((p) => ({
        prompt_id: p.prompt_id,
        user_id: args.user_id,
        prompt_text: p.prompt_text,
        model: p.model,
        provider: p.provider,
        config_blob: p.config_blob,
      }));
      await tx`
        insert into public.prompts ${tx(promptValues, "prompt_id", "user_id", "prompt_text", "model", "provider", "config_blob")}
        on conflict (prompt_id, user_id) do nothing
      `;
    }

    // 3. Bulk-insert calls. Map (sqlite.run_id, prompt_id, sample_index)
    //    onto the new pg run uuid + user/brand context.
    const callIdByKey = new Map<string, string>();
    if (calls.length > 0) {
      // Check once if migration 0017's search_queries_json column exists so
      // zero-downtime deploys never fail before the migration runs.
      const colCheck = (await tx`
        select 1 as ok
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'calls'
          and column_name = 'search_queries_json'
        limit 1
      `) as unknown as Array<{ ok: number }>;
      const hasSearchQueriesCol = colCheck.length > 0;

      const callValues = calls.map((c) => ({
        run_id: run_id_pg,
        user_id: args.user_id,
        brand_id: args.brand_id,
        prompt_id: c.prompt_id,
        sample_index: c.sample_index,
        ts: c.ts,
        response_text: c.response_text,
        search_results_json: c.search_results_json,
        search_queries_json: c.search_queries_json ?? "[]",
        latency_ms: c.latency_ms,
        tokens_in: c.tokens_in,
        tokens_out: c.tokens_out,
        cost_usd: c.cost_usd,
      }));
      const inserted = hasSearchQueriesCol
        ? ((await tx`
            insert into public.calls ${tx(
              callValues,
              "run_id",
              "user_id",
              "brand_id",
              "prompt_id",
              "sample_index",
              "ts",
              "response_text",
              "search_results_json",
              "search_queries_json",
              "latency_ms",
              "tokens_in",
              "tokens_out",
              "cost_usd",
            )}
            returning id, prompt_id, sample_index
          `) as unknown as Array<{
            id: string;
            prompt_id: string;
            sample_index: number;
          }>)
        : ((await tx`
            insert into public.calls ${tx(
              callValues,
              "run_id",
              "user_id",
              "brand_id",
              "prompt_id",
              "sample_index",
              "ts",
              "response_text",
              "search_results_json",
              "latency_ms",
              "tokens_in",
              "tokens_out",
              "cost_usd",
            )}
            returning id, prompt_id, sample_index
          `) as unknown as Array<{
            id: string;
            prompt_id: string;
            sample_index: number;
          }>);
      for (const row of inserted) {
        callIdByKey.set(`${row.prompt_id}|${row.sample_index}`, row.id);
      }
    }

    // 4. Bulk-insert citations referencing the call rows we just inserted.
    //    SQLite stores citations keyed by (run_id, prompt_id, sample_index);
    //    we resolve to the call_id (uuid) we got back from step 3.
    if (citations.length > 0) {
      const citationValues = citations
        .map((c) => {
          const callId = callIdByKey.get(
            `${c.prompt_id}|${c.sample_index}`,
          );
          if (!callId) return null; // Citation orphaned from a failed call; drop.
          return {
            call_id: callId,
            run_id: run_id_pg,
            user_id: args.user_id,
            brand_id: args.brand_id,
            brand: c.brand,
            matched_text: c.matched_text,
            kind: c.kind,
          };
        })
        .filter((v): v is NonNullable<typeof v> => v !== null);

      if (citationValues.length > 0) {
        await tx`
          insert into public.citations ${tx(
            citationValues,
            "call_id",
            "run_id",
            "user_id",
            "brand_id",
            "brand",
            "matched_text",
            "kind",
          )}
        `;
      }
    }

    await writeRunMetrics(tx, {
      run_id: run_id_pg,
      user_id: args.user_id,
      brand_id: args.brand_id,
      job_id: args.job_id,
      computed_at: runRow.finished_at ?? runRow.started_at,
      brand_name: args.brand_name,
      competitor_names: args.competitor_names,
    });

    return { run_id_pg };
  }) as { run_id_pg: string };
}
