import { NextResponse } from "next/server";
import { HostedConfigSchema } from "@openllmrank/shared/config";
import { guardedFetch, GuardedFetchError } from "@openllmrank/crawl";
import type { CallRow, CitationRow, PromptRow } from "openllmrank/src/core/db";
import { extractSourceAnatomy } from "openllmrank/src/core/insights";
import {
  inspectPageHtmlForBrands,
  pickThirdPartyUrlsToVerify,
} from "openllmrank/src/core/source-verify";
import { fetchAllRows } from "../../../../../lib/fetch-all-rows";
import { serviceClient, userClient } from "../../../../../lib/supabase-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

const MAX_URLS = 8;
const CONCURRENCY = 4;
const TIMEOUT_MS = 6_000;
const MAX_BYTES = 250_000;

export async function POST(_req: Request, ctx: Ctx) {
  const { brandId } = await ctx.params;
  const supabase = await userClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in" }, { status: 401 });

  // RLS verifies the caller owns this brand OR is a shared member of its account.
  const { data: brand } = await supabase
    .from("brands")
    .select("id,user_id,name,website,config_jsonb")
    .eq("id", brandId)
    .is("archived_at", null)
    .maybeSingle();
  if (!brand) return NextResponse.json({ error: "Brand not found" }, { status: 404 });

  // Find latest run for this brand (via RLS).
  const { data: latestRun } = await supabase
    .from("run_metrics")
    .select("run_id")
    .eq("brand_id", brandId)
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!latestRun?.run_id) {
    return NextResponse.json({ error: "No completed runs to verify yet" }, { status: 400 });
  }
  const runId = latestRun.run_id as string;

  const { data: pgCalls, error: callsErr } = await fetchAllRows<Record<string, unknown>>(
    (from, to) =>
      supabase
        .from("calls")
        .select("id,prompt_id,sample_index,ts,response_text,search_results_json,latency_ms,tokens_in,tokens_out,cost_usd,error_code,error_message")
        .eq("run_id", runId)
        .order("id")
        .range(from, to),
  );
  if (callsErr || !pgCalls) {
    return NextResponse.json({ error: callsErr?.message ?? "Failed to load run calls" }, { status: 500 });
  }

  const calls: CallRow[] = (pgCalls as Array<Record<string, unknown>>).map((c) => ({
    run_id: runId,
    prompt_id: String(c.prompt_id),
    sample_index: Number(c.sample_index),
    ts: String(c.ts),
    response_text: String(c.response_text ?? ""),
    search_results_json:
      typeof c.search_results_json === "string"
        ? c.search_results_json
        : JSON.stringify(c.search_results_json ?? []),
    latency_ms: Number(c.latency_ms ?? 0),
    tokens_in: Number(c.tokens_in ?? 0),
    tokens_out: Number(c.tokens_out ?? 0),
    cost_usd: Number(c.cost_usd ?? 0),
    error_code: (c.error_code as string | null) ?? null,
    error_message: (c.error_message as string | null) ?? null,
  }));

  const callLookup = new Map(
    (pgCalls as Array<{ id: string; prompt_id: string; sample_index: number }>).map((c) => [
      c.id,
      { prompt_id: c.prompt_id, sample_index: c.sample_index },
    ]),
  );

  const promptIds = [...new Set(calls.map((c) => c.prompt_id))];
  const [promptsRes, citationsRes] = await Promise.all([
    promptIds.length > 0
      ? supabase
          .from("prompts")
          .select("prompt_id,prompt_text,model,provider,config_blob,created_at")
          .in("prompt_id", promptIds)
      : Promise.resolve({ data: [], error: null }),
    fetchAllRows<{ call_id: string; brand: string; matched_text: string; kind: string }>(
      (from, to) =>
        supabase
          .from("citations")
          .select("call_id,brand,matched_text,kind")
          .eq("run_id", runId)
          .order("id")
          .range(from, to),
    ),
  ]);

  if (citationsRes.error) {
    return NextResponse.json({ error: citationsRes.error.message }, { status: 500 });
  }

  const citations: CitationRow[] = ((citationsRes.data ?? []) as Array<{
    call_id: string;
    brand: string;
    matched_text: string;
    kind: string;
  }>)
    .map((cit): CitationRow | null => {
      const ref = callLookup.get(cit.call_id);
      if (!ref) return null;
      return {
        run_id: runId,
        prompt_id: ref.prompt_id,
        sample_index: ref.sample_index,
        brand: cit.brand,
        matched_text: cit.matched_text,
        kind: cit.kind,
      };
    })
    .filter((c): c is CitationRow => c !== null);

  const parsedCfg = brand.config_jsonb ? HostedConfigSchema.safeParse(brand.config_jsonb) : null;
  const cfg = parsedCfg?.success ? parsedCfg.data : null;
  const brandName = (brand.name as string) ?? cfg?.brand.name ?? "";
  const brandWebsite = (brand.website as string | null) ?? cfg?.brand.website ?? null;
  const brandAliases = cfg?.brand.aliases ?? [];
  const competitors = cfg?.competitors ?? [];

  const anatomy = extractSourceAnatomy({
    calls,
    citations,
    prompts: (promptsRes.data ?? []) as PromptRow[],
    brandName,
    brandWebsite,
    competitorNames: competitors.map((c) => c.name),
    competitorAliases: competitors.flatMap((c) => c.aliases),
    competitorWebsites: competitors
      .map((c) => c.website)
      .filter((w): w is string => Boolean(w)),
  });

  const targets = pickThirdPartyUrlsToVerify(anatomy, MAX_URLS);
  if (targets.length === 0) {
    return NextResponse.json({ ok: true, checked: 0, checks: [] });
  }

  const rows: Array<{
    run_id: string;
    user_id: string;
    brand_id: string;
    source_url: string;
    domain: string;
    http_status: number | null;
    brand_mentioned: boolean | null;
    competitors_mentioned: string[];
    excerpt: string | null;
    error_reason: string | null;
    checked_at: string;
  }> = [];

  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    const batchOut = await Promise.all(
      batch.map(async (target) => {
        const nowIso = new Date().toISOString();
        try {
          const res = await guardedFetch(target.url, {
            followRedirects: true,
            maxRedirects: 4,
            maxBytes: MAX_BYTES,
            timeoutMs: TIMEOUT_MS,
          });
          const ct = (res.headers["content-type"] ?? "").toLowerCase();
          if (res.status >= 400) {
            return {
              run_id: runId,
              user_id: brand.user_id as string,
              brand_id: brandId,
              source_url: target.url,
              domain: target.domain,
              http_status: res.status,
              brand_mentioned: null,
              competitors_mentioned: [] as string[],
              excerpt: null,
              error_reason: `HTTP ${res.status}`,
              checked_at: nowIso,
            };
          }
          if (ct && !ct.includes("text/html") && !ct.includes("text/plain") && !ct.includes("application/xhtml")) {
            return {
              run_id: runId,
              user_id: brand.user_id as string,
              brand_id: brandId,
              source_url: target.url,
              domain: target.domain,
              http_status: res.status,
              brand_mentioned: null,
              competitors_mentioned: [] as string[],
              excerpt: null,
              error_reason: `non-HTML (${ct.split(";")[0]})`,
              checked_at: nowIso,
            };
          }
          const body = res.body ?? "";
          if (body.trim().length < 80) {
            return {
              run_id: runId,
              user_id: brand.user_id as string,
              brand_id: brandId,
              source_url: target.url,
              domain: target.domain,
              http_status: res.status,
              brand_mentioned: null,
              competitors_mentioned: [] as string[],
              excerpt: null,
              error_reason: "empty or JS-only body",
              checked_at: nowIso,
            };
          }
          const inspected = inspectPageHtmlForBrands({
            html: body,
            brandName,
            brandAliases,
            brandWebsite,
            competitors,
          });
          return {
            run_id: runId,
            user_id: brand.user_id as string,
            brand_id: brandId,
            source_url: target.url,
            domain: target.domain,
            http_status: res.status,
            brand_mentioned: inspected.brandMentioned,
            competitors_mentioned: inspected.competitorsMentioned,
            excerpt: inspected.excerpt,
            error_reason: null,
            checked_at: nowIso,
          };
        } catch (err) {
          const reason =
            err instanceof GuardedFetchError
              ? err.code
              : err instanceof Error
                ? err.message.slice(0, 120)
                : "fetch_failed";
          return {
            run_id: runId,
            user_id: brand.user_id as string,
            brand_id: brandId,
            source_url: target.url,
            domain: target.domain,
            http_status: null,
            brand_mentioned: null,
            competitors_mentioned: [] as string[],
            excerpt: null,
            error_reason: reason,
            checked_at: nowIso,
          };
        }
      }),
    );
    rows.push(...batchOut);
  }

  const { error: upsertErr } = await serviceClient()
    .from("run_source_checks")
    .upsert(rows, { onConflict: "run_id,source_url" });
  if (upsertErr) {
    return NextResponse.json(
      { error: `Could not persist source checks: ${upsertErr.message}` },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    checked: rows.length,
    verifiedPresent: rows.filter((r) => r.brand_mentioned === true).length,
    verifiedAbsent: rows.filter((r) => r.brand_mentioned === false).length,
    unverifiable: rows.filter((r) => r.brand_mentioned === null).length,
  });
}
