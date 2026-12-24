import type { SQL } from "bun";
import { guardedFetch, GuardedFetchError } from "@openllmrank/crawl";
import type { CallRow, CitationRow, PromptRow } from "openllmrank/src/core/db";
import { extractSourceAnatomy } from "openllmrank/src/core/insights";
import {
  inspectPageHtmlForBrands,
  pickThirdPartyUrlsToVerify,
} from "openllmrank/src/core/source-verify";

const MAX_URLS = 8;
const CONCURRENCY = 4;
const TIMEOUT_MS = 6_000;
const MAX_BYTES = 250_000;

export type VerifiedSourceRow = {
  source_url: string;
  domain: string;
  http_status: number | null;
  brand_mentioned: boolean | null;
  competitors_mentioned: string[];
  excerpt: string | null;
  error_reason: string | null;
};

async function checkOneUrl(args: {
  url: string;
  domain: string;
  brandName: string;
  brandAliases?: string[];
  brandWebsite?: string | null;
  competitors: Array<{ name: string; aliases?: string[]; website?: string | null }>;
}): Promise<VerifiedSourceRow> {
  try {
    const res = await guardedFetch(args.url, {
      followRedirects: true,
      maxRedirects: 4,
      maxBytes: MAX_BYTES,
      timeoutMs: TIMEOUT_MS,
    });
    const contentType = (res.headers["content-type"] ?? "").toLowerCase();
    if (res.status >= 400) {
      return {
        source_url: args.url,
        domain: args.domain,
        http_status: res.status,
        brand_mentioned: null,
        competitors_mentioned: [],
        excerpt: null,
        error_reason: `HTTP ${res.status}`,
      };
    }
    if (contentType && !contentType.includes("text/html") && !contentType.includes("text/plain") && !contentType.includes("application/xhtml")) {
      return {
        source_url: args.url,
        domain: args.domain,
        http_status: res.status,
        brand_mentioned: null,
        competitors_mentioned: [],
        excerpt: null,
        error_reason: `non-HTML content (${contentType.split(";")[0]})`,
      };
    }
    const body = res.body ?? "";
    if (body.trim().length < 80) {
      return {
        source_url: args.url,
        domain: args.domain,
        http_status: res.status,
        brand_mentioned: null,
        competitors_mentioned: [],
        excerpt: null,
        error_reason: "empty or JS-only body",
      };
    }
    const inspected = inspectPageHtmlForBrands({
      html: body,
      brandName: args.brandName,
      brandAliases: args.brandAliases,
      brandWebsite: args.brandWebsite,
      competitors: args.competitors,
    });
    return {
      source_url: args.url,
      domain: args.domain,
      http_status: res.status,
      brand_mentioned: inspected.brandMentioned,
      competitors_mentioned: inspected.competitorsMentioned,
      excerpt: inspected.excerpt,
      error_reason: null,
    };
  } catch (err) {
    const reason =
      err instanceof GuardedFetchError
        ? err.code
        : err instanceof Error
          ? err.message.slice(0, 120)
          : "fetch_failed";
    return {
      source_url: args.url,
      domain: args.domain,
      http_status: null,
      brand_mentioned: null,
      competitors_mentioned: [],
      excerpt: null,
      error_reason: reason,
    };
  }
}

/**
 * Best-effort SSRF-guarded verification of the top cited third-party URLs
 * for a freshly persisted run. Persists results into public.run_source_checks.
 * Silently no-ops if migration 0017 has not been applied yet.
 */
export async function verifyTopRunSources(
  sql: SQL,
  args: {
    run_id_pg: string;
    user_id: string;
    brand_id: string;
    brand: { name: string; aliases?: string[]; website?: string | null };
    competitors: Array<{ name: string; aliases?: string[]; website?: string | null }>;
  },
): Promise<number> {
  // Check if run_source_checks exists before making outbound requests.
  const tableCheck = (await sql`
    select 1 as ok
    from information_schema.tables
    where table_schema = 'public' and table_name = 'run_source_checks'
    limit 1
  `) as unknown as Array<{ ok: number }>;
  if (tableCheck.length === 0) return 0;

  const callRows = (await sql`
    select c.prompt_id, c.sample_index, c.ts::text as ts, c.response_text,
           c.search_results_json::text as search_results_json,
           c.latency_ms, c.tokens_in, c.tokens_out, c.cost_usd
    from public.calls c
    where c.run_id = ${args.run_id_pg}
  `) as unknown as Array<{
    prompt_id: string;
    sample_index: number;
    ts: string;
    response_text: string;
    search_results_json: string;
    latency_ms: number;
    tokens_in: number;
    tokens_out: number;
    cost_usd: number;
  }>;

  if (callRows.length === 0) return 0;

  const calls: CallRow[] = callRows.map((c) => ({
    run_id: args.run_id_pg,
    prompt_id: c.prompt_id,
    sample_index: c.sample_index,
    ts: c.ts,
    response_text: c.response_text,
    search_results_json: c.search_results_json,
    latency_ms: Number(c.latency_ms),
    tokens_in: Number(c.tokens_in),
    tokens_out: Number(c.tokens_out),
    cost_usd: Number(c.cost_usd),
    error_code: null,
    error_message: null,
  }));

  const [citationRows, promptRows] = await Promise.all([
    sql`
      select c.run_id::text as run_id, calls.prompt_id, calls.sample_index,
             c.brand, c.matched_text, c.kind
      from public.citations c
      join public.calls calls on calls.id = c.call_id
      where c.run_id = ${args.run_id_pg}
    ` as unknown as Promise<CitationRow[]>,
    sql`
      select distinct p.prompt_id, p.prompt_text, p.model, p.provider,
             p.config_blob, p.created_at::text as created_at
      from public.prompts p
      join public.calls c on c.prompt_id = p.prompt_id and c.user_id = p.user_id
      where c.run_id = ${args.run_id_pg}
    ` as unknown as Promise<PromptRow[]>,
  ]);

  const anatomy = extractSourceAnatomy({
    calls,
    citations: citationRows,
    prompts: promptRows,
    brandName: args.brand.name,
    brandWebsite: args.brand.website,
    competitorNames: args.competitors.map((c) => c.name),
    competitorAliases: args.competitors.flatMap((c) => c.aliases ?? []),
    competitorWebsites: args.competitors
      .map((c) => c.website)
      .filter((w): w is string => Boolean(w)),
  });

  const targets = pickThirdPartyUrlsToVerify(anatomy, MAX_URLS);
  if (targets.length === 0) return 0;

  const results: VerifiedSourceRow[] = [];
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map((t) =>
        checkOneUrl({
          url: t.url,
          domain: t.domain,
          brandName: args.brand.name,
          brandAliases: args.brand.aliases,
          brandWebsite: args.brand.website,
          competitors: args.competitors,
        }),
      ),
    );
    results.push(...batchResults);
  }

  for (const r of results) {
    await sql`
      insert into public.run_source_checks (
        run_id, user_id, brand_id, source_url, domain,
        http_status, brand_mentioned, competitors_mentioned, excerpt, error_reason
      )
      values (
        ${args.run_id_pg}, ${args.user_id}, ${args.brand_id},
        ${r.source_url}, ${r.domain},
        ${r.http_status}, ${r.brand_mentioned}, ${r.competitors_mentioned},
        ${r.excerpt}, ${r.error_reason}
      )
      on conflict (run_id, source_url) do update set
        http_status = excluded.http_status,
        brand_mentioned = excluded.brand_mentioned,
        competitors_mentioned = excluded.competitors_mentioned,
        excerpt = excluded.excerpt,
        error_reason = excluded.error_reason,
        checked_at = now()
    `;
  }

  return results.length;
}
