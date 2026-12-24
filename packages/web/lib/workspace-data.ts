import { HostedConfigSchema } from "@openllmrank/shared/config";
import {
  buildFixPrompt,
  CrawlResultSchema,
  domainInputToOrigin,
  FindingSchema,
  Phase1Schema,
  type Finding,
  type Phase1,
} from "@openllmrank/crawl";
import type { CallRow, CitationRow, PromptRow } from "openllmrank/src/core/db";
import { computeRates, type CitationRate } from "openllmrank/src/core/gap";
import {
  buildActionPlan,
  buildQuestionSummaries,
  computeHeadlineMetrics,
  computeRivalNotes,
  discoverUntrackedBrands,
  extractSourceAnatomy,
  type ActionItem,
  type CrawlFindingBrief,
  type HeadlineMetrics,
  type QuestionSummary,
  type RivalNotes,
  type SourceAnatomy,
  type SourcePageCheck,
  type UntrackedBrand,
} from "openllmrank/src/core/insights";
import type { DashBrand, RunMetric } from "./dashboard-data";
import { fetchAllRows } from "./fetch-all-rows";
import { ownSitePages } from "./own-site-pages";
import { serviceClient, userClient } from "./supabase-server";

export type BrandAnnotation = {
  id: string;
  label: string;
  note: string | null;
  annotated_at: string;
};

export type ActionStateMap = Record<
  string,
  { status: "open" | "shipped" | "dismissed"; shipped_at: string | null }
>;

export type BrandCrawlHealth = {
  domain: string;
  state: "queued" | "running" | "complete" | "partial" | "failed";
  createdAt: string;
  finishedAt: string | null;
  pagesCrawled: number;
  pagesDiscovered: number;
  failureReason: string | null;
  phase1: Phase1 | null;
  findings: Finding[];
  headlineCount: number;
  fixPrompt: string | null;
};

export type BrandWorkspaceData = {
  headline: HeadlineMetrics;
  sourceAnatomy: SourceAnatomy;
  rivalNotes: RivalNotes;
  questions: QuestionSummary[];
  untrackedBrands: UntrackedBrand[];
  actions: ActionItem[];
  annotations: BrandAnnotation[];
  actionStates: ActionStateMap;
  crawlHealth: BrandCrawlHealth | null;
  trackedCompetitors: string[];
  verifiedSourcesCount: number;
};

type PgCall = {
  id: string;
  prompt_id: string;
  sample_index: number;
  ts: string;
  response_text: string;
  search_results_json: unknown;
  search_queries_json?: unknown;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: string | number;
  error_code: string | null;
  error_message: string | null;
};

type PgCitation = {
  call_id: string;
  brand: string;
  matched_text: string;
  kind: string;
};

async function loadRunBundle(
  runId: string,
): Promise<{ calls: CallRow[]; citations: CitationRow[]; prompts: PromptRow[] }> {
  const supabase = await userClient();

  // Gracefully fall back if migration 0017's search_queries_json column is not yet applied.
  let pgCalls: PgCall[] | null = null;
  const withFanout = await fetchAllRows<PgCall>((from, to) =>
    supabase
      .from("calls")
      .select(
        "id,prompt_id,sample_index,ts,response_text,search_results_json,search_queries_json,latency_ms,tokens_in,tokens_out,cost_usd,error_code,error_message",
      )
      .eq("run_id", runId)
      .order("id")
      .range(from, to),
  );
  if (!withFanout.error) {
    pgCalls = withFanout.data;
  } else {
    const fallback = await fetchAllRows<PgCall>((from, to) =>
      supabase
        .from("calls")
        .select(
          "id,prompt_id,sample_index,ts,response_text,search_results_json,latency_ms,tokens_in,tokens_out,cost_usd,error_code,error_message",
        )
        .eq("run_id", runId)
        .order("id")
        .range(from, to),
    );
    if (fallback.error) throw new Error(`calls: ${fallback.error.message}`);
    pgCalls = fallback.data;
  }

  const rawCalls = pgCalls;
  const calls: CallRow[] = rawCalls.map((c) => ({
    run_id: runId,
    prompt_id: c.prompt_id,
    sample_index: c.sample_index,
    ts: c.ts,
    response_text: c.response_text,
    search_results_json:
      typeof c.search_results_json === "string"
        ? c.search_results_json
        : JSON.stringify(c.search_results_json ?? []),
    search_queries_json:
      typeof c.search_queries_json === "string"
        ? c.search_queries_json
        : JSON.stringify(c.search_queries_json ?? []),
    latency_ms: Number(c.latency_ms),
    tokens_in: Number(c.tokens_in),
    tokens_out: Number(c.tokens_out),
    cost_usd: Number(c.cost_usd),
    error_code: c.error_code,
    error_message: c.error_message,
  }));

  const callLookup = new Map(
    rawCalls.map((c) => [c.id, { prompt_id: c.prompt_id, sample_index: c.sample_index }]),
  );

  const promptIds = [...new Set(calls.map((c) => c.prompt_id))];
  const [promptsRes, citationsRes] = await Promise.all([
    promptIds.length > 0
      ? supabase
          .from("prompts")
          .select("prompt_id,prompt_text,model,provider,config_blob,created_at")
          .in("prompt_id", promptIds)
      : Promise.resolve({ data: [], error: null }),
    fetchAllRows<PgCitation>((from, to) =>
      supabase
        .from("citations")
        .select("call_id,brand,matched_text,kind")
        .eq("run_id", runId)
        .order("id")
        .range(from, to),
    ),
  ]);

  if (promptsRes.error) throw new Error(`prompts: ${promptsRes.error.message}`);
  if (citationsRes.error) throw new Error(`citations: ${citationsRes.error.message}`);

  const citations: CitationRow[] = ((citationsRes.data ?? []) as PgCitation[])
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

  return {
    calls,
    citations,
    prompts: (promptsRes.data ?? []) as PromptRow[],
  };
}

async function loadLatestCrawlHealth(
  website: string | null,
): Promise<BrandCrawlHealth | null> {
  if (!website) return null;
  const origin = domainInputToOrigin(website);
  if (!origin) return null;
  const domain = new URL(origin).hostname;

  try {
    const { data, error } = await serviceClient()
      .from("crawl_checks")
      .select(
        "domain,state,phase1_jsonb,findings_jsonb,pages_crawled,pages_discovered,failure_reason,created_at,finished_at",
      )
      .eq("domain", domain)
      .eq("delisted", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) return null;

    const phase1Parsed = Phase1Schema.safeParse(data.phase1_jsonb);
    const phase1 = phase1Parsed.success ? phase1Parsed.data : null;

    const rawFindings = Array.isArray(data.findings_jsonb) ? data.findings_jsonb : [];
    const findings: Finding[] = [];
    for (const item of rawFindings) {
      const parsed = FindingSchema.safeParse(item);
      if (parsed.success) findings.push(parsed.data);
    }

    let fixPrompt: string | null = null;
    if (
      phase1 &&
      (data.state === "complete" || data.state === "partial" || data.state === "failed")
    ) {
      const asResult = CrawlResultSchema.safeParse({
        schema_version: 1,
        domain: data.domain,
        state: data.state,
        failure_reason: data.failure_reason ?? null,
        pages_crawled: data.pages_crawled ?? 0,
        pages_discovered: data.pages_discovered ?? 0,
        phase1,
        findings,
      });
      if (asResult.success) fixPrompt = buildFixPrompt(asResult.data);
    }

    return {
      domain: data.domain as string,
      state: data.state as BrandCrawlHealth["state"],
      createdAt: data.created_at as string,
      finishedAt: (data.finished_at as string | null) ?? null,
      pagesCrawled: Number(data.pages_crawled ?? 0),
      pagesDiscovered: Number(data.pages_discovered ?? 0),
      failureReason: (data.failure_reason as string | null) ?? null,
      phase1,
      findings,
      headlineCount: findings.filter((f) => f.tier === "headline").length,
      fixPrompt,
    };
  } catch {
    return null;
  }
}

async function loadWorkspacePersistence(brandId: string): Promise<{
  annotations: BrandAnnotation[];
  actionStates: ActionStateMap;
  brandConfig: ReturnType<typeof HostedConfigSchema.safeParse> | null;
}> {
  const supabase = await userClient();

  const [annRes, actRes, brandRes] = await Promise.all([
    supabase
      .from("brand_annotations")
      .select("id,label,note,annotated_at")
      .eq("brand_id", brandId)
      .order("annotated_at", { ascending: true }),
    supabase
      .from("brand_action_states")
      .select("action_key,status,shipped_at")
      .eq("brand_id", brandId),
    supabase
      .from("brands")
      .select("config_jsonb")
      .eq("id", brandId)
      .maybeSingle(),
  ]);

  // Gracefully degrade if migration 0012 has not been applied yet.
  const annotations: BrandAnnotation[] = annRes.error
    ? []
    : ((annRes.data ?? []) as BrandAnnotation[]);

  const actionStates: ActionStateMap = {};
  if (!actRes.error && actRes.data) {
    for (const row of actRes.data as Array<{
      action_key: string;
      status: "open" | "shipped" | "dismissed";
      shipped_at: string | null;
    }>) {
      actionStates[row.action_key] = {
        status: row.status,
        shipped_at: row.shipped_at,
      };
    }
  }

  const brandConfig = brandRes.data?.config_jsonb
    ? HostedConfigSchema.safeParse(brandRes.data.config_jsonb)
    : null;

  return { annotations, actionStates, brandConfig };
}

async function loadRunSourceChecks(runId: string): Promise<SourcePageCheck[]> {
  try {
    const supabase = await userClient();
    const { data, error } = await supabase
      .from("run_source_checks")
      .select(
        "source_url,domain,http_status,brand_mentioned,competitors_mentioned,excerpt,error_reason,checked_at",
      )
      .eq("run_id", runId);
    if (error || !data) return [];
    return (
      data as Array<{
        source_url: string;
        domain: string;
        http_status: number | null;
        brand_mentioned: boolean | null;
        competitors_mentioned: string[] | null;
        excerpt: string | null;
        error_reason: string | null;
        checked_at: string;
      }>
    ).map((row) => ({
      sourceUrl: row.source_url,
      domain: row.domain,
      httpStatus: row.http_status,
      brandMentioned: row.brand_mentioned,
      competitorsMentioned: row.competitors_mentioned ?? [],
      excerpt: row.excerpt,
      errorReason: row.error_reason,
      checkedAt: row.checked_at,
    }));
  } catch {
    return [];
  }
}

export async function getBrandWorkspaceData(args: {
  brand: DashBrand;
  metrics: RunMetric[];
}): Promise<BrandWorkspaceData | null> {
  const latest = args.metrics.at(-1);
  if (!latest) return null;
  const previous = args.metrics.at(-2);

  const [latestBundle, prevBundle, persistence, crawlHealth, sourceChecks] = await Promise.all([
    loadRunBundle(latest.run_id),
    previous ? loadRunBundle(previous.run_id) : Promise.resolve(null),
    loadWorkspacePersistence(args.brand.id),
    loadLatestCrawlHealth(args.brand.website),
    loadRunSourceChecks(latest.run_id),
  ]);

  const cfg = persistence.brandConfig?.success ? persistence.brandConfig.data : null;
  const competitorNames =
    cfg?.competitors.map((c) => c.name) ??
    latest.per_competitor_jsonb.map((c) => c.name);
  const competitorWebsites = cfg?.competitors
    .map((c) => c.website)
    .filter((w): w is string => Boolean(w));
  const competitorAliases = cfg?.competitors.flatMap((c) => c.aliases);
  const allBrandNames = [args.brand.name, ...competitorNames];

  const rates = computeRates(
    latestBundle.calls,
    latestBundle.citations,
    latestBundle.prompts,
    allBrandNames,
  );

  let previousRates: CitationRate[] | undefined;
  if (prevBundle) {
    previousRates = computeRates(
      prevBundle.calls,
      prevBundle.citations,
      prevBundle.prompts,
      allBrandNames,
    );
  }

  const headline = computeHeadlineMetrics({
    calls: latestBundle.calls,
    citations: latestBundle.citations,
    prompts: latestBundle.prompts,
    brandName: args.brand.name,
    competitorNames,
  });

  const sourceAnatomy = extractSourceAnatomy({
    calls: latestBundle.calls,
    citations: latestBundle.citations,
    prompts: latestBundle.prompts,
    brandName: args.brand.name,
    brandWebsite: args.brand.website ?? cfg?.brand.website ?? null,
    competitorNames,
    competitorAliases,
    competitorWebsites,
    sourceChecks,
  });

  const rivalNotes = computeRivalNotes({
    latestCalls: latestBundle.calls,
    latestCitations: latestBundle.citations,
    latestPrompts: latestBundle.prompts,
    previousCalls: prevBundle?.calls ?? null,
    previousCitations: prevBundle?.citations ?? null,
    previousPrompts: prevBundle?.prompts ?? null,
    brandName: args.brand.name,
    brandWebsite: args.brand.website ?? cfg?.brand.website ?? null,
    competitorNames,
    competitorAliases,
    competitorWebsites,
  });

  const questions = buildQuestionSummaries({
    calls: latestBundle.calls,
    citations: latestBundle.citations,
    prompts: latestBundle.prompts,
    rates,
    brandName: args.brand.name,
    brandWebsite: args.brand.website ?? cfg?.brand.website ?? null,
    competitorNames,
    competitorAliases,
    competitorWebsites,
    previousRates,
  });

  const untrackedBrands = discoverUntrackedBrands({
    calls: latestBundle.calls,
    prompts: latestBundle.prompts,
    brandName: args.brand.name,
    brandAliases: cfg?.brand.aliases ?? [],
    competitors:
      cfg?.competitors ??
      competitorNames.map((name) => ({ name, aliases: [] })),
  });

  const crawlBriefs: CrawlFindingBrief[] = (crawlHealth?.findings ?? []).map((f) => ({
    type: f.type,
    severity: f.severity,
    url: "url" in f ? f.url : undefined,
    bot: "bot" in f ? f.bot : undefined,
    category: "category" in f ? f.category : undefined,
  }));

  const actions = buildActionPlan({
    questions,
    sourceAnatomy,
    brandName: args.brand.name,
    brandWebsite: args.brand.website ?? cfg?.brand.website ?? null,
    crawlFindings: crawlBriefs,
    rivalNotes,
    ownPages: await ownSitePages(args.brand.website ?? cfg?.brand.website ?? null),
    maxActions: 6,
  });

  return {
    headline,
    sourceAnatomy,
    rivalNotes,
    questions,
    untrackedBrands,
    actions,
    annotations: persistence.annotations,
    actionStates: persistence.actionStates,
    crawlHealth,
    trackedCompetitors: competitorNames,
    verifiedSourcesCount: sourceChecks.length,
  };
}
