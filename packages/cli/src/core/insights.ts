import type { CallRow, CitationRow, PromptRow } from "./db";
import type { CitationRate, GapRow } from "./gap";
import type { GroundedSource } from "./types";

export type SourceCategory =
  | "own"
  | "competitor"
  | "review"
  | "editorial"
  | "community";

export type SourceStatus = "own" | "competitor" | "present" | "missing";

export type PromptIntent =
  | "Comparison"
  | "Alternatives"
  | "Reputation"
  | "Use-case"
  | "Discovery";

export type ActionBucket = "Technical" | "Off-Site" | "On-Site" | "Positioning";

export type HeadlineMetrics = {
  /** Share of all successful sampled answers where the brand was cited (0..1). */
  answerCitationRate: number;
  /** Share of all successful sampled answers where a URL or grounded source cited the brand (0..1). */
  linkedCitationRate: number;
  /** Share of distinct buyer questions where the brand appeared at least once (0..1). */
  promptCoverage: number;
  promptsCited: number;
  promptsTotal: number;
  /** Own citations / (own + tracked competitor citations), 0..1. */
  shareOfVoice: number;
  samplesTotal: number;
  citedSamples: number;
  linkedSamples: number;
};

export type SourceSummary = {
  key: string;
  domain: string;
  url: string;
  displayPath: string;
  title: string | null;
  category: SourceCategory;
  answersCiting: number;
  totalAnswers: number;
  providers: string[];
  competitorsPresent: string[];
  ownPresent: boolean;
  status: SourceStatus;
  guidance: string;
};

export type SourceAnatomy = {
  totalUrls: number;
  uniqueDomains: number;
  thirdPartyShare: number;
  categoryCounts: Record<SourceCategory, number>;
  categoryShares: Record<SourceCategory, number>;
  topSources: SourceSummary[];
};

export type SampleEvidence = {
  runId: string;
  sampleIndex: number;
  ts: string;
  responseText: string;
  cited: boolean;
  linked: boolean;
  competitorsCited: string[];
  sources: Array<{
    url: string;
    domain: string;
    title?: string;
    category: SourceCategory;
    ownPresent: boolean;
    competitorsPresent: string[];
  }>;
};

export type QuestionSummary = {
  key: string;
  promptText: string;
  intent: PromptIntent;
  brandRate: number;
  linkedRate: number;
  leader: { name: string; rate: number } | null;
  gapScore: number;
  deltaPts: number | null;
  outcome: "winning" | "losing" | "tied" | "nobody_cited";
  perProvider: Record<string, number>;
  samplesTotal: number;
  samplesByProvider: Record<string, SampleEvidence[]>;
};

export type UntrackedBrand = {
  name: string;
  answers: number;
  rate: number;
  prompts: number;
};

export type CrawlFindingBrief = {
  type: string;
  severity: "critical" | "warning" | "info";
  url?: string;
  bot?: string;
  category?: string;
};

export type ActionItem = {
  key: string;
  priority: number;
  bucket: ActionBucket;
  impact: string;
  title: string;
  summary: string;
  evidence: string;
  urls: string[];
  outreach: string | null;
  agentPrompt: string | null;
};

const REVIEW_DOMAINS = new Set([
  "g2.com",
  "capterra.com",
  "trustradius.com",
  "getapp.com",
  "softwareadvice.com",
  "gartner.com",
  "peerspot.com",
  "trustpilot.com",
  "producthunt.com",
  "alternativeto.net",
  "slant.co",
  "sourceforge.net",
  "saashub.com",
]);

const COMMUNITY_DOMAINS = new Set([
  "reddit.com",
  "youtube.com",
  "youtu.be",
  "news.ycombinator.com",
  "quora.com",
  "github.com",
  "stackoverflow.com",
  "stackexchange.com",
  "dev.to",
  "medium.com",
  "substack.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "indiehackers.com",
]);

const UNTRACKED_STOPWORDS = new Set([
  "overview",
  "summary",
  "conclusion",
  "pros",
  "cons",
  "pricing",
  "price",
  "features",
  "key features",
  "best for",
  "why it stands out",
  "why choose it",
  "recommendation",
  "recommendations",
  "verdict",
  "bottom line",
  "final verdict",
  "note",
  "important",
  "limitations",
  "strengths",
  "weaknesses",
  "use cases",
  "alternatives",
  "comparison",
  "free plan",
  "free tier",
  "enterprise",
  "starter",
  "growth",
  "business",
  "security",
  "privacy",
  "compliance",
  "gdpr",
  "hipaa",
  "soc 2",
  "open source",
  "self-hosted",
  "cloud",
  "support",
  "integrations",
  "ease of use",
  "setup",
  "scalability",
  "analytics",
  "reporting",
  "dashboard",
  "best overall",
  "best value",
  "best budget",
  "best free",
  "runner-up",
  "honorable mention",
  "honorable mentions",
  "key takeaway",
  "key takeaways",
  "next steps",
  "how to choose",
  "what to look for",
  "criteria",
  "buyer criteria",
]);

export function safeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function normalizeHostname(urlOrHost: string | undefined | null): string | null {
  if (!urlOrHost) return null;
  const trimmed = urlOrHost.trim();
  if (!trimmed) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

export function registrableDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/^www\./, "");
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join(".");
  if (["co.uk", "com.au", "co.jp", "co.nz", "com.br", "co.in"].includes(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

export function parseSearchResults(raw: string | unknown): GroundedSource[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim() || raw === "[]") return [];
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const out: GroundedSource[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { url?: unknown; title?: unknown; snippet?: unknown };
    if (typeof rec.url !== "string" || !safeHttpUrl(rec.url)) continue;
    out.push({
      url: rec.url,
      title: typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : undefined,
      snippet: typeof rec.snippet === "string" && rec.snippet.trim() ? rec.snippet.trim() : undefined,
    });
  }
  return out;
}

/**
 * Gemini returns grounding chunks behind `vertexaisearch.cloud.google.com`
 * redirect wrappers whose `title` is typically the real publisher domain
 * (e.g., `g2.com`, `pcmag.com`). Resolve that cleanly so publisher leaderboards
 * show real publishers rather than an API proxy artifact.
 */
export function resolveSourceDomain(source: GroundedSource): {
  domain: string;
  displayPath: string;
  isVertexRedirect: boolean;
} {
  let parsed: URL;
  try {
    parsed = new URL(source.url);
  } catch {
    return { domain: source.url, displayPath: "", isVertexRedirect: false };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const isVertex =
    host === "vertexaisearch.cloud.google.com" ||
    host.endsWith(".vertexaisearch.cloud.google.com");

  if (isVertex) {
    const titleDomain = source.title ? normalizeHostname(source.title) : null;
    if (titleDomain && !titleDomain.includes("vertexaisearch")) {
      return {
        domain: registrableDomain(titleDomain),
        displayPath: source.title && source.title !== titleDomain ? source.title : "(via Google grounding)",
        isVertexRedirect: true,
      };
    }
    return {
      domain: "google-grounding",
      displayPath: source.title ?? "(Google Search grounding link)",
      isVertexRedirect: true,
    };
  }

  const domain = registrableDomain(host);
  const path = `${parsed.pathname}${parsed.search}`.replace(/\/$/, "") || "/";
  return {
    domain,
    displayPath: path.length > 72 ? `${path.slice(0, 69)}…` : path,
    isVertexRedirect: false,
  };
}

export function classifySourceCategory(
  domain: string,
  ownDomain: string | null,
  competitorDomains: Set<string>,
  competitorSlugs: string[],
): SourceCategory {
  const reg = registrableDomain(domain);
  if (ownDomain && reg === registrableDomain(ownDomain)) return "own";
  if (competitorDomains.has(reg)) return "competitor";
  const label = reg.split(".")[0] ?? "";
  if (label.length >= 4 && competitorSlugs.some((slug) => label === slug || label.includes(slug))) {
    return "competitor";
  }
  if (REVIEW_DOMAINS.has(reg)) return "review";
  if (COMMUNITY_DOMAINS.has(reg)) return "community";
  return "editorial";
}

export function inferPromptIntent(
  promptText: string,
  brandName: string,
  competitorNames: string[],
): PromptIntent {
  const lower = promptText.toLowerCase();
  const brandLower = brandName.toLowerCase();
  const hasBrand = brandLower.length >= 2 && lower.includes(brandLower);
  const hasComp = competitorNames.some((c) => c.length >= 2 && lower.includes(c.toLowerCase()));

  if (/\bvs\.?\b|\bversus\b|\bcompare\b|\bcomparison\b/.test(lower) || (hasBrand && hasComp)) {
    return "Comparison";
  }
  if (/\balternative(s)?\b|\breplace(ment)?\b|\bswitch(ing)?\s+from\b|\binstead of\b/.test(lower)) {
    return "Alternatives";
  }
  if (hasBrand || /\bworth it\b|\breview(s)?\b|\bpros and cons\b|\bpricing\b/.test(lower)) {
    return "Reputation";
  }
  if (/\bhow to\b|\bfor\s+(a\s+)?(small|growing|enterprise|b2b|saas|startup|teams|founders|ecommerce)\b|\bwith\s+/.test(lower)) {
    return "Use-case";
  }
  return "Discovery";
}

export function computeHeadlineMetrics(args: {
  calls: CallRow[];
  citations: CitationRow[];
  prompts: PromptRow[];
  brandName: string;
  competitorNames: string[];
}): HeadlineMetrics {
  const okCalls = args.calls.filter((c) => c.error_code === null);
  const samplesTotal = okCalls.length;
  const promptById = new Map(args.prompts.map((p) => [p.prompt_id, p]));

  const validCallKeys = new Set(
    okCalls.map((c) => `${c.run_id}|${c.prompt_id}|${c.sample_index}`),
  );

  const ownCitedKeys = new Set<string>();
  const ownLinkedKeys = new Set<string>();
  const competitorCitedKeys = new Map<string, Set<string>>();
  for (const comp of args.competitorNames) competitorCitedKeys.set(comp, new Set());

  const promptsAll = new Set<string>();
  for (const c of okCalls) {
    const p = promptById.get(c.prompt_id);
    if (p) promptsAll.add(p.prompt_text);
  }
  const promptsCitedSet = new Set<string>();

  for (const cit of args.citations) {
    const key = `${cit.run_id}|${cit.prompt_id}|${cit.sample_index}`;
    if (!validCallKeys.has(key)) continue;
    if (cit.brand === args.brandName) {
      ownCitedKeys.add(key);
      if (cit.kind === "url" || cit.kind === "grounded_source") {
        ownLinkedKeys.add(key);
      }
      const p = promptById.get(cit.prompt_id);
      if (p) promptsCitedSet.add(p.prompt_text);
    } else if (competitorCitedKeys.has(cit.brand)) {
      competitorCitedKeys.get(cit.brand)!.add(key);
    }
  }

  const citedSamples = ownCitedKeys.size;
  const linkedSamples = ownLinkedKeys.size;
  let competitorSampleHits = 0;
  for (const set of competitorCitedKeys.values()) competitorSampleHits += set.size;
  const totalHits = citedSamples + competitorSampleHits;

  return {
    answerCitationRate: samplesTotal > 0 ? citedSamples / samplesTotal : 0,
    linkedCitationRate: samplesTotal > 0 ? linkedSamples / samplesTotal : 0,
    promptCoverage: promptsAll.size > 0 ? promptsCitedSet.size / promptsAll.size : 0,
    promptsCited: promptsCitedSet.size,
    promptsTotal: promptsAll.size,
    shareOfVoice: totalHits > 0 ? citedSamples / totalHits : 0,
    samplesTotal,
    citedSamples,
    linkedSamples,
  };
}

function slugifyBrand(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function buildSourceGuidance(args: {
  category: SourceCategory;
  status: SourceStatus;
  domain: string;
  answersCiting: number;
  totalAnswers: number;
  competitorsPresent: string[];
  brandName: string;
}): string {
  const share = `${args.answersCiting}/${args.totalAnswers} answers`;
  const comps = args.competitorsPresent.length
    ? args.competitorsPresent.join(", ")
    : "tracked competitors";
  if (args.category === "own") {
    return `AI engines already retrieve this page (${share}). Keep claims dated, server-rendered, and structured with clear comparison tables so it keeps winning citations.`;
  }
  if (args.category === "competitor") {
    return `A competitor-owned page cited in ${share}. Inspect the criteria and proof points it covers, then publish a server-rendered comparison or decision page on your own domain answering the same buyer questions.`;
  }
  if (args.category === "review") {
    if (args.status === "missing") {
      return `Cited in ${share} with ${comps} present and ${args.brandName} not detected in the source metadata. Verify your ${args.domain} category placement, keep pricing/features current, and build verified customer reviews mentioning your core use cases.`;
    }
    return `High-authority review source (${share}) where ${args.brandName} already appears. Keep reviews fresh and verify secondary category listings.`;
  }
  if (args.category === "community") {
    if (args.status === "missing") {
      return `Community discussions on ${args.domain} appeared in ${share} (${comps} referenced). Participate authentically in active buyer threads and ensure current product docs answer the exact caveats raised there.`;
    }
    return `Community source (${share}) referencing ${args.brandName}. Check the response excerpts for outdated caveats or stale pricing claims.`;
  }
  if (args.status === "missing") {
    return `Third-party editorial page cited in ${share} (${comps} surfaced, ${args.brandName} not detected). Pitch the author/editor with verified differentiators, current pricing, and a clear comparison summary.`;
  }
  return `Third-party editorial page (${share}) where ${args.brandName} is already detected. Monitor quarterly so your description stays accurate.`;
}

export function extractSourceAnatomy(args: {
  calls: CallRow[];
  citations: CitationRow[];
  prompts: PromptRow[];
  brandName: string;
  brandWebsite?: string | null;
  competitorNames: string[];
  competitorWebsites?: string[];
  maxSources?: number;
}): SourceAnatomy {
  const okCalls = args.calls.filter((c) => c.error_code === null);
  const totalAnswers = okCalls.length;
  const promptById = new Map(args.prompts.map((p) => [p.prompt_id, p]));
  const ownDomain = normalizeHostname(args.brandWebsite);
  const competitorDomains = new Set<string>(
    (args.competitorWebsites ?? [])
      .map((u) => normalizeHostname(u))
      .filter((h): h is string => Boolean(h))
      .map(registrableDomain),
  );
  const competitorSlugs = args.competitorNames
    .map(slugifyBrand)
    .filter((s) => s.length >= 4);

  // Build map of citations per (callKey) -> brands cited via grounded_source or in response
  const groundedBrandsByCallUrl = new Map<string, Set<string>>();
  const responseBrandsByCall = new Map<string, Set<string>>();
  for (const cit of args.citations) {
    const callKey = `${cit.run_id}|${cit.prompt_id}|${cit.sample_index}`;
    if (!responseBrandsByCall.has(callKey)) responseBrandsByCall.set(callKey, new Set());
    responseBrandsByCall.get(callKey)!.add(cit.brand);

    if (cit.kind === "grounded_source") {
      const k = `${callKey}|${cit.matched_text}`;
      if (!groundedBrandsByCallUrl.has(k)) groundedBrandsByCallUrl.set(k, new Set());
      groundedBrandsByCallUrl.get(k)!.add(cit.brand);
    }
  }

  const categoryCounts: Record<SourceCategory, number> = {
    own: 0,
    competitor: 0,
    review: 0,
    editorial: 0,
    community: 0,
  };

  type Bucket = {
    key: string;
    domain: string;
    url: string;
    displayPath: string;
    title: string | null;
    category: SourceCategory;
    answerKeys: Set<string>;
    providers: Set<string>;
    competitors: Set<string>;
    ownPresent: boolean;
  };
  const buckets = new Map<string, Bucket>();
  const allDomains = new Set<string>();
  let totalUrls = 0;

  for (const call of okCalls) {
    const sources = parseSearchResults(call.search_results_json);
    if (sources.length === 0) continue;
    const callKey = `${call.run_id}|${call.prompt_id}|${call.sample_index}`;
    const provider = promptById.get(call.prompt_id)?.provider ?? "unknown";
    const callBrands = responseBrandsByCall.get(callKey) ?? new Set<string>();
    const seenInCall = new Set<string>();

    for (const src of sources) {
      const resolved = resolveSourceDomain(src);
      if (resolved.domain === "google-grounding") continue;
      totalUrls += 1;
      allDomains.add(resolved.domain);

      const category = classifySourceCategory(
        resolved.domain,
        ownDomain,
        competitorDomains,
        competitorSlugs,
      );
      categoryCounts[category] += 1;

      // Group Vertex redirects by publisher domain; group normal URLs by canonical host+path
      const bucketKey = resolved.isVertexRedirect
        ? `domain:${resolved.domain}`
        : `url:${resolved.domain}${resolved.displayPath.split("?")[0]}`;

      if (seenInCall.has(bucketKey)) continue;
      seenInCall.add(bucketKey);

      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          key: bucketKey,
          domain: resolved.domain,
          url: resolved.isVertexRedirect ? `https://${resolved.domain}` : src.url,
          displayPath: resolved.displayPath,
          title: src.title ?? null,
          category,
          answerKeys: new Set(),
          providers: new Set(),
          competitors: new Set(),
          ownPresent: category === "own",
        };
        buckets.set(bucketKey, bucket);
      }

      bucket.answerKeys.add(callKey);
      bucket.providers.add(provider);

      const urlBrands = groundedBrandsByCallUrl.get(`${callKey}|${src.url}`) ?? new Set<string>();
      const haystack = `${src.url} ${src.title ?? ""} ${src.snippet ?? ""}`.toLowerCase();
      if (
        urlBrands.has(args.brandName) ||
        (args.brandName.length >= 3 && haystack.includes(args.brandName.toLowerCase()))
      ) {
        bucket.ownPresent = true;
      }
      for (const comp of args.competitorNames) {
        if (
          urlBrands.has(comp) ||
          (comp.length >= 3 && haystack.includes(comp.toLowerCase())) ||
          // If a third-party source was retrieved in an answer that cited the competitor but NOT the own brand,
          // attribute the competitor presence signal only when grounded or when the domain is that competitor's.
          (category === "competitor" && callBrands.has(comp))
        ) {
          bucket.competitors.add(comp);
        }
      }
    }
  }

  const thirdPartyCount =
    categoryCounts.review + categoryCounts.editorial + categoryCounts.community;
  const thirdPartyShare = totalUrls > 0 ? thirdPartyCount / totalUrls : 0;
  const categoryShares: Record<SourceCategory, number> = {
    own: totalUrls > 0 ? categoryCounts.own / totalUrls : 0,
    competitor: totalUrls > 0 ? categoryCounts.competitor / totalUrls : 0,
    review: totalUrls > 0 ? categoryCounts.review / totalUrls : 0,
    editorial: totalUrls > 0 ? categoryCounts.editorial / totalUrls : 0,
    community: totalUrls > 0 ? categoryCounts.community / totalUrls : 0,
  };

  const maxSources = args.maxSources ?? 15;
  const topSources: SourceSummary[] = [...buckets.values()]
    .sort((a, b) => b.answerKeys.size - a.answerKeys.size || a.domain.localeCompare(b.domain))
    .slice(0, maxSources)
    .map((b) => {
      const status: SourceStatus =
        b.category === "own"
          ? "own"
          : b.category === "competitor"
            ? "competitor"
            : b.ownPresent
              ? "present"
              : "missing";
      const competitorsPresent = [...b.competitors].sort();
      return {
        key: b.key,
        domain: b.domain,
        url: b.url,
        displayPath: b.displayPath,
        title: b.title,
        category: b.category,
        answersCiting: b.answerKeys.size,
        totalAnswers,
        providers: [...b.providers].sort(),
        competitorsPresent,
        ownPresent: b.ownPresent,
        status,
        guidance: buildSourceGuidance({
          category: b.category,
          status,
          domain: b.domain,
          answersCiting: b.answerKeys.size,
          totalAnswers,
          competitorsPresent,
          brandName: args.brandName,
        }),
      };
    });

  return {
    totalUrls,
    uniqueDomains: allDomains.size,
    thirdPartyShare,
    categoryCounts,
    categoryShares,
    topSources,
  };
}

export function buildQuestionSummaries(args: {
  calls: CallRow[];
  citations: CitationRow[];
  prompts: PromptRow[];
  rates: CitationRate[];
  brandName: string;
  brandWebsite?: string | null;
  competitorNames: string[];
  previousRates?: CitationRate[];
}): QuestionSummary[] {
  const promptById = new Map(args.prompts.map((p) => [p.prompt_id, p]));
  const ownDomain = normalizeHostname(args.brandWebsite);
  const competitorSlugs = args.competitorNames.map(slugifyBrand).filter((s) => s.length >= 4);
  const competitorDomains = new Set<string>();

  const questionTexts = [...new Set(args.rates.map((r) => r.prompt_text))];
  const okCalls = args.calls.filter((c) => c.error_code === null);

  // Index citations by call key
  const citationsByCall = new Map<string, CitationRow[]>();
  for (const cit of args.citations) {
    const k = `${cit.run_id}|${cit.prompt_id}|${cit.sample_index}`;
    if (!citationsByCall.has(k)) citationsByCall.set(k, []);
    citationsByCall.get(k)!.push(cit);
  }

  const prevRateByQuestion = new Map<string, number>();
  if (args.previousRates && args.previousRates.length > 0) {
    for (const qText of questionTexts) {
      const prevRows = args.previousRates.filter(
        (r) => r.prompt_text === qText && r.brand === args.brandName,
      );
      const total = prevRows.reduce((n, r) => n + r.samples_total, 0);
      if (total > 0) {
        const cited = prevRows.reduce((n, r) => n + r.samples_with_citation, 0);
        prevRateByQuestion.set(qText, cited / total);
      }
    }
  }

  const summaries: QuestionSummary[] = questionTexts.map((promptText, idx) => {
    const qRates = args.rates.filter((r) => r.prompt_text === promptText);
    const ownRows = qRates.filter((r) => r.brand === args.brandName);
    const samplesTotal = ownRows.reduce((n, r) => n + r.samples_total, 0);
    const citedTotal = ownRows.reduce((n, r) => n + r.samples_with_citation, 0);
    const brandRate = samplesTotal > 0 ? citedTotal / samplesTotal : 0;

    const perProvider: Record<string, number> = {};
    for (const row of ownRows) {
      perProvider[row.provider] = row.rate;
    }

    const compScores = args.competitorNames
      .map((name) => {
        const rows = qRates.filter((r) => r.brand === name);
        const t = rows.reduce((n, r) => n + r.samples_total, 0);
        const c = rows.reduce((n, r) => n + r.samples_with_citation, 0);
        return { name, rate: t > 0 ? c / t : 0 };
      })
      .sort((a, b) => b.rate - a.rate);
    const topComp = compScores[0];
    const leaderRate = topComp?.rate ?? 0;
    const gapScore = leaderRate - brandRate;

    const outcome: QuestionSummary["outcome"] =
      brandRate === 0 && leaderRate === 0
        ? "nobody_cited"
        : gapScore > 0.005
          ? "losing"
          : gapScore < -0.005
            ? "winning"
            : "tied";

    const matchingPromptIds = new Set(
      args.prompts.filter((p) => p.prompt_text === promptText).map((p) => p.prompt_id),
    );
    const qCalls = okCalls
      .filter((c) => matchingPromptIds.has(c.prompt_id))
      .sort((a, b) => a.sample_index - b.sample_index || b.ts.localeCompare(a.ts));

    let linkedCount = 0;
    const samplesByProvider: Record<string, SampleEvidence[]> = {};
    for (const call of qCalls) {
      const provider = promptById.get(call.prompt_id)?.provider ?? "unknown";
      const k = `${call.run_id}|${call.prompt_id}|${call.sample_index}`;
      const callCits = citationsByCall.get(k) ?? [];
      const cited = callCits.some((c) => c.brand === args.brandName);
      const linked = callCits.some(
        (c) => c.brand === args.brandName && (c.kind === "url" || c.kind === "grounded_source"),
      );
      if (linked) linkedCount += 1;
      const competitorsCited = [
        ...new Set(callCits.filter((c) => c.brand !== args.brandName).map((c) => c.brand)),
      ];

      const rawSources = parseSearchResults(call.search_results_json);
      const sources = rawSources
        .map((src) => {
          const resolved = resolveSourceDomain(src);
          if (resolved.domain === "google-grounding") return null;
          const cat = classifySourceCategory(
            resolved.domain,
            ownDomain,
            competitorDomains,
            competitorSlugs,
          );
          const hay = `${src.url} ${src.title ?? ""} ${src.snippet ?? ""}`.toLowerCase();
          const ownPresent =
            cat === "own" ||
            callCits.some((c) => c.brand === args.brandName && c.kind === "grounded_source" && c.matched_text === src.url) ||
            (args.brandName.length >= 3 && hay.includes(args.brandName.toLowerCase()));
          const compsPresent = args.competitorNames.filter(
            (name) =>
              callCits.some((c) => c.brand === name && c.kind === "grounded_source" && c.matched_text === src.url) ||
              (name.length >= 3 && hay.includes(name.toLowerCase())),
          );
          return {
            url: resolved.isVertexRedirect ? `https://${resolved.domain}` : src.url,
            domain: resolved.domain,
            title: src.title,
            category: cat,
            ownPresent,
            competitorsPresent: compsPresent,
          };
        })
        .filter((s): s is NonNullable<typeof s> => s !== null);

      if (!samplesByProvider[provider]) samplesByProvider[provider] = [];
      samplesByProvider[provider]!.push({
        runId: call.run_id,
        sampleIndex: call.sample_index,
        ts: call.ts,
        responseText: call.response_text,
        cited,
        linked,
        competitorsCited,
        sources,
      });
    }

    const prevRate = prevRateByQuestion.get(promptText);
    const deltaPts = prevRate === undefined ? null : Math.round((brandRate - prevRate) * 100);

    return {
      key: `q-${idx + 1}`,
      promptText,
      intent: inferPromptIntent(promptText, args.brandName, args.competitorNames),
      brandRate,
      linkedRate: qCalls.length > 0 ? linkedCount / qCalls.length : 0,
      leader: topComp && topComp.rate > 0 ? topComp : null,
      gapScore,
      deltaPts,
      outcome,
      perProvider,
      samplesTotal,
      samplesByProvider,
    };
  });

  return summaries.sort((a, b) => b.gapScore - a.gapScore || a.brandRate - b.brandRate);
}

/**
 * Deterministically discover untracked brands/products frequently recommended
 * in bold list headers (`1. **Umami**`, `- **Simple Analytics** — ...`).
 * Zero LLM cost and works offline in both CLI and hosted dashboard.
 */
export function discoverUntrackedBrands(args: {
  calls: CallRow[];
  prompts: PromptRow[];
  brandName: string;
  brandAliases?: string[];
  competitors: Array<{ name: string; aliases?: string[] }>;
  maxResults?: number;
}): UntrackedBrand[] {
  const okCalls = args.calls.filter((c) => c.error_code === null);
  if (okCalls.length === 0) return [];

  const promptById = new Map(args.prompts.map((p) => [p.prompt_id, p]));
  const trackedLower = new Set<string>();
  const addTracked = (v: string) => {
    const clean = v.trim().toLowerCase();
    if (clean) trackedLower.add(clean);
  };
  addTracked(args.brandName);
  for (const a of args.brandAliases ?? []) addTracked(a);
  for (const c of args.competitors) {
    addTracked(c.name);
    for (const a of c.aliases ?? []) addTracked(a);
  }

  // Matches bold product names at the start of list items or headings:
  //   "1. **Umami**" / "- **Simple Analytics**:" / "### **Mixpanel**"
  const pattern = /(?:^|\n)\s*(?:\d+\.|[-*+]|#{1,4})\s+\*{2}([^*\n]{2,36})\*{2}(?=\s*(?:[:—–-]|(?:\(|\[)|\n|$))/g;

  const hits = new Map<string, { display: string; calls: Set<string>; prompts: Set<string> }>();

  for (const call of okCalls) {
    const callKey = `${call.run_id}|${call.prompt_id}|${call.sample_index}`;
    const promptText = promptById.get(call.prompt_id)?.prompt_text ?? call.prompt_id;
    let match: RegExpExecArray | null;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(call.response_text)) !== null) {
      const raw = match[1]!.replace(/\s*\([^)]*\)\s*$/, "").replace(/[:–—-]+$/, "").trim();
      if (raw.length < 2 || raw.length > 34) continue;
      if (raw.split(/\s+/).length > 4) continue;
      if (!/[A-Z]/.test(raw[0]!)) continue;

      const lower = raw.toLowerCase();
      if (UNTRACKED_STOPWORDS.has(lower)) continue;
      if ([...trackedLower].some((t) => lower === t || (t.length >= 4 && lower.includes(t)) || (lower.length >= 4 && t.includes(lower)))) {
        continue;
      }

      let entry = hits.get(lower);
      if (!entry) {
        entry = { display: raw, calls: new Set(), prompts: new Set() };
        hits.set(lower, entry);
      }
      entry.calls.add(callKey);
      entry.prompts.add(promptText);
    }
  }

  const minAnswers = okCalls.length >= 10 ? 2 : 1;
  return [...hits.values()]
    .filter((h) => h.calls.size >= minAnswers)
    .sort((a, b) => b.calls.size - a.calls.size || b.prompts.size - a.prompts.size)
    .slice(0, args.maxResults ?? 5)
    .map((h) => ({
      name: h.display,
      answers: h.calls.size,
      rate: h.calls.size / okCalls.length,
      prompts: h.prompts.size,
    }));
}

export function buildActionPlan(args: {
  questions: QuestionSummary[];
  sourceAnatomy: SourceAnatomy;
  brandName: string;
  brandWebsite?: string | null;
  crawlFindings?: CrawlFindingBrief[];
  maxActions?: number;
}): ActionItem[] {
  const actions: ActionItem[] = [];
  const site = normalizeHostname(args.brandWebsite) ?? "your site";
  const maxActions = args.maxActions ?? 5;

  // 1. Technical / crawlability blockers (highest leverage when present)
  const crawlIssues = (args.crawlFindings ?? []).filter(
    (f) => f.severity === "critical" || (f.type === "bot_blocked" && f.category === "ai_search"),
  );
  if (crawlIssues.length > 0) {
    const blockedAi = crawlIssues.filter((f) => f.type === "bot_blocked" && f.category === "ai_search");
    const orphans = crawlIssues.filter((f) => f.type === "orphan_page");
    const broken = crawlIssues.filter((f) => f.type === "broken_internal_link");
    const title = blockedAi.length > 0
      ? `Unblock ${blockedAi.map((b) => b.bot).join(", ")} in robots.txt on ${site}`
      : orphans.length > 0
        ? `Link ${orphans.length} orphaned page${orphans.length === 1 ? "" : "s"} into ${site}'s internal navigation`
        : `Repair ${broken.length} broken internal link${broken.length === 1 ? "" : "s"} blocking crawlers on ${site}`;
    const urls = crawlIssues.map((f) => f.url).filter((u): u is string => Boolean(u)).slice(0, 5);
    actions.push({
      key: `tech:${crawlIssues[0]!.type}`,
      priority: actions.length + 1,
      bucket: "Technical",
      impact: "Removes crawler access blocker across all AI engines",
      title,
      summary: `Your crawl check detected ${crawlIssues.length} headline crawl-path issue${crawlIssues.length === 1 ? "" : "s"} on ${site}. AI search fetchers cannot cite pages they cannot reach or parse cleanly.`,
      evidence: urls.length > 0
        ? `Affected URLs: ${urls.join(", ")}`
        : `robots.txt blocks: ${blockedAi.map((b) => b.bot).join(", ")}`,
      urls,
      outreach: null,
      agentPrompt: `Fix the crawlability findings on ${site} so AI search crawlers (OAI-SearchBot, Claude-SearchBot, PerplexityBot) and Googlebot can reach every commercial page within 2 clicks from /. Findings: ${JSON.stringify(crawlIssues.slice(0, 10))}`,
    });
  }

  // 2. Missing high-frequency review marketplaces (G2, Capterra, etc.)
  const missingReviews = args.sourceAnatomy.topSources.filter(
    (s) => s.category === "review" && s.status === "missing",
  );
  if (missingReviews.length > 0 && actions.length < maxActions) {
    const pickedReviews: typeof missingReviews = [];
    const seenReviewDomains = new Set<string>();
    for (const s of missingReviews) {
      if (seenReviewDomains.has(s.domain)) continue;
      seenReviewDomains.add(s.domain);
      pickedReviews.push(s);
      if (pickedReviews.length >= 2) break;
    }
    const top = pickedReviews[0]!;
    const totalHits = missingReviews
      .filter((s) => seenReviewDomains.has(s.domain))
      .reduce((n, s) => n + s.answersCiting, 0);
    const comps = [...new Set(missingReviews.flatMap((s) => s.competitorsPresent))].slice(0, 4);
    actions.push({
      key: `offsite-review:${top.domain}`,
      priority: actions.length + 1,
      bucket: "Off-Site",
      impact: `Covers ${Math.min(totalHits, top.totalAnswers)} / ${top.totalAnswers} answers`,
      title: `Strengthen ${args.brandName}'s presence on ${pickedReviews.map((s) => s.domain).join(" & ")}`,
      summary: `Review marketplaces were retrieved across ${Math.min(totalHits, top.totalAnswers)} answers where ${comps.length ? comps.join(", ") : "competitors"} surfaced and ${args.brandName} was not detected in the cited listing.`,
      evidence: `Top cited listing: ${top.domain}${top.displayPath} (${top.answersCiting}/${top.totalAnswers} answers across ${top.providers.join(", ")}).`,
      urls: pickedReviews.map((s) => s.url),
      outreach: `Audit your category tags on ${top.domain} so ${args.brandName} appears in every category buyers ask about, refresh product descriptions with current 2026 capabilities, and invite recent customers to leave verified reviews mentioning those exact use cases.`,
      agentPrompt: null,
    });
  }

  // 3. Missing editorial listicles / media articles
  const missingEditorial = args.sourceAnatomy.topSources.filter(
    (s) => s.category === "editorial" && s.status === "missing",
  );
  if (missingEditorial.length > 0 && actions.length < maxActions) {
    const picked: typeof missingEditorial = [];
    const seenEdDomains = new Set<string>();
    for (const s of missingEditorial) {
      if (seenEdDomains.has(s.domain)) continue;
      seenEdDomains.add(s.domain);
      picked.push(s);
      if (picked.length >= 2) break;
    }
    const totalHits = picked.reduce((n, s) => n + s.answersCiting, 0);
    const comps = [...new Set(picked.flatMap((s) => s.competitorsPresent))].slice(0, 4);
    actions.push({
      key: `offsite-editorial:${picked[0]!.domain}`,
      priority: actions.length + 1,
      bucket: "Off-Site",
      impact: `Covers ${Math.min(totalHits, picked[0]!.totalAnswers)} / ${picked[0]!.totalAnswers} answers`,
      title: `Get listed on ${picked.map((s) => s.domain).join(" & ")}`,
      summary: `AI engines repeatedly pulled these third-party comparison pages (${picked.map((s) => `${s.domain} (${s.answersCiting}×)`).join(", ")}) where ${comps.length ? comps.join(", ") : "rivals"} appear and ${args.brandName} is missing.`,
      evidence: `Retrieved by ${[...new Set(picked.flatMap((s) => s.providers))].join(", ")}.`,
      urls: picked.map((s) => s.url),
      outreach: `Reach out to the editors of ${picked.map((s) => s.domain).join(" and ")} with a concise 3-point differentiation note, verified pricing, and a live comparison link on ${site} they can cite directly.`,
      agentPrompt: null,
    });
  }

  // 4. Community threads (Reddit / YouTube) where competitors appear
  const missingCommunity = args.sourceAnatomy.topSources.filter(
    (s) => s.category === "community" && s.status === "missing",
  );
  if (missingCommunity.length > 0 && actions.length < maxActions) {
    const top = missingCommunity[0]!;
    actions.push({
      key: `offsite-community:${top.domain}`,
      priority: actions.length + 1,
      bucket: "Positioning",
      impact: `Cited in ${top.answersCiting} / ${top.totalAnswers} answers`,
      title: `Build authentic buyer proof on ${top.domain}`,
      summary: `Engines grounded answers on ${top.domain} discussions (${top.answersCiting} times) where ${top.competitorsPresent.length ? top.competitorsPresent.join(", ") : "competitors"} were recommended without ${args.brandName}.`,
      evidence: `Top source: ${top.domain}${top.displayPath} (${top.providers.join(", ")}).`,
      urls: [top.url],
      outreach: `Inspect the top threads on ${top.domain}, note the exact buyer objections or criteria people raise, address them clearly in a public FAQ on ${site}, and engage transparently where buyers ask for recommendations.`,
      agentPrompt: null,
    });
  }

  // 5. Top losing buyer questions -> concrete on-site decision/comparison pages (deduplicated by question!)
  const losingQuestions = args.questions.filter((q) => q.outcome === "losing");
  for (const q of losingQuestions) {
    if (actions.length >= maxActions) break;
    const leader = q.leader;
    const gapPts = Math.round(q.gapScore * 100);
    const compSources = Object.values(q.samplesByProvider)
      .flat()
      .flatMap((s) => s.sources)
      .filter((s) => s.category === "competitor" || (leader && s.competitorsPresent.includes(leader.name)));
    const topSource = compSources[0];
    const missingProviders = Object.entries(q.perProvider)
      .filter(([, r]) => r === 0)
      .map(([p]) => p);

    actions.push({
      key: `onsite:${q.promptText.toLowerCase().slice(0, 60)}`,
      priority: actions.length + 1,
      bucket: q.intent === "Reputation" ? "Positioning" : "On-Site",
      impact: `Closes ${gapPts}-pt gap (${Math.round(q.brandRate * 100)}% vs ${leader ? `${leader.name} ${Math.round(leader.rate * 100)}%` : "rivals"})`,
      title: q.intent === "Comparison" && leader
        ? `Publish a server-rendered ${args.brandName} vs ${leader.name} comparison page on ${site}`
        : `Ship a dedicated decision page on ${site} answering "${q.promptText.length > 60 ? q.promptText.slice(0, 57) + "…" : q.promptText}"`,
      summary: `${leader ? `${leader.name} leads at ${Math.round(leader.rate * 100)}%` : "Competitors lead"} while ${args.brandName} appears in ${Math.round(q.brandRate * 100)}% of samples${missingProviders.length ? ` (0% on ${missingProviders.join(", ")})` : ""}.${topSource ? ` AI engines specifically retrieved ${topSource.domain} on this question.` : ""}`,
      evidence: `Buyer question (${q.intent}): "${q.promptText}" · ${q.samplesTotal} samples across ${Object.keys(q.perProvider).length} providers.`,
      urls: topSource ? [topSource.url] : [],
      outreach: null,
      agentPrompt: `Create or update a server-rendered decision page on ${site} directly answering the buyer question "${q.promptText}". Requirements: (1) direct 2-sentence answer in the opening paragraph, (2) scannable HTML comparison table against ${leader?.name ?? "category alternatives"} covering pricing, setup, compliance, and core criteria, (3) dated first-party evidence & FAQPage JSON-LD, (4) linked within 2 clicks from the homepage.`,
    });
  }

  return actions.map((a, idx) => ({ ...a, priority: idx + 1 }));
}

export function gapRowsToProviderAverages(
  rates: CitationRate[],
  brandName: string,
): Record<string, number> {
  const byProvider = new Map<string, { cited: number; total: number }>();
  for (const r of rates) {
    if (r.brand !== brandName) continue;
    const cur = byProvider.get(r.provider) ?? { cited: 0, total: 0 };
    cur.cited += r.samples_with_citation;
    cur.total += r.samples_total;
    byProvider.set(r.provider, cur);
  }
  const out: Record<string, number> = {};
  for (const [provider, v] of byProvider) {
    out[provider] = v.total > 0 ? v.cited / v.total : 0;
  }
  return out;
}

export function computeCompetitorRates(
  rates: CitationRate[],
  competitorNames: string[],
): Array<{ name: string; rate: number }> {
  return competitorNames
    .map((name) => {
      const rows = rates.filter((r) => r.brand === name);
      const total = rows.reduce((n, r) => n + r.samples_total, 0);
      const cited = rows.reduce((n, r) => n + r.samples_with_citation, 0);
      return { name, rate: total > 0 ? cited / total : 0 };
    })
    .sort((a, b) => b.rate - a.rate);
}

export function hasAnyGap(gaps: GapRow[]): boolean {
  return gaps.some((g) => g.gap_score > 0);
}
