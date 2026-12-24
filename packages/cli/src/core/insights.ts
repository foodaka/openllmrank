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
  /** Share of answers whose own text names the brand or its domain (0..1). */
  namedInAnswerRate: number;
  /** Share of answers where the brand shows up only in a web source the AI read, not in the text (0..1). */
  sourceOnlyRate: number;
  /** Share of distinct buyer questions where the brand appeared at least once (0..1). */
  promptCoverage: number;
  promptsCited: number;
  promptsTotal: number;
  /** Own citations / (own + tracked competitor citations), 0..1. */
  shareOfVoice: number;
  samplesTotal: number;
  citedSamples: number;
  linkedSamples: number;
  namedSamples: number;
  sourceOnlySamples: number;
};

export type SourceVerificationState =
  | "verified_present"
  | "verified_absent"
  | "unverifiable";

export type SourcePageCheck = {
  sourceUrl: string;
  domain: string;
  httpStatus: number | null;
  brandMentioned: boolean | null;
  competitorsMentioned: string[];
  excerpt: string | null;
  errorReason: string | null;
  checkedAt?: string;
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
  verification?: {
    state: SourceVerificationState;
    httpStatus: number | null;
    excerpt: string | null;
    errorReason: string | null;
    checkedAt?: string;
  };
};

export type RivalPageGain = {
  url: string;
  domain: string;
  displayPath: string;
  title: string | null;
  competitor: string;
  providers: string[];
  answersCiting: number;
  isComparisonPage: boolean;
};

export type RivalThirdPartyGain = {
  url: string;
  domain: string;
  displayPath: string;
  title: string | null;
  category: SourceCategory;
  competitorsPresent: string[];
  providers: string[];
  answersCiting: number;
};

export type CompetitorMover = {
  name: string;
  previousRate: number;
  latestRate: number;
  deltaPts: number;
};

export type RivalNotes = {
  comparedToRun: boolean;
  newCompetitorPages: RivalPageGain[];
  newThirdPartyGains: RivalThirdPartyGain[];
  competitorMovers: CompetitorMover[];
  summaryBullets: string[];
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
  searchQueries: string[];
  sources: Array<{
    url: string;
    domain: string;
    title?: string;
    category: SourceCategory;
    ownPresent: boolean;
    competitorsPresent: string[];
  }>;
};

export type SearchFanoutQuery = {
  query: string;
  providers: string[];
  count: number;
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
  searchQueries: SearchFanoutQuery[];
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

export function parseSearchQueries(raw: string | unknown): string[] {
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
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const q = item.trim();
    if (!q) continue;
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

export function isComparisonPath(pathOrUrl: string): boolean {
  return /(?:^|\/|-)(?:vs|versus|compare|comparison|alternative|alternatives)(?:\/|-|$|\?)/i.test(
    pathOrUrl,
  );
}

/** A "best X", "top 10", alternatives, comparison or review page. */
export function isListOrReviewPage(text: string): boolean {
  return (
    isComparisonPath(text) ||
    /(?:^|[^a-z])(?:best|top|reviews?|compared|ranked|picks)(?:[^a-z]|$)/i.test(text)
  );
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

// Review marketplaces by brand label, so getapp.ca, getapp.co.uk and
// softwareadvice.ie count the same as their .com sites.
const REVIEW_LABELS = new Set([
  "g2",
  "capterra",
  "getapp",
  "softwareadvice",
  "trustradius",
  "gartner",
  "peerspot",
  "trustpilot",
  "producthunt",
  "alternativeto",
  "slant",
  "sourceforge",
  "saashub",
  "softwaresuggest",
  "saasworthy",
  "spotsaas",
  "technologycounter",
  "crozdesk",
  "softwareworld",
  "goodfirms",
  "selecthub",
  "financesonline",
  "comparably",
  "cbinsights",
  "featuredcustomers",
  "itqlick",
  "saasgenius",
]);

// Words too common in product names to identify a company's domain on their
// own ("Pacer for Teams" is identified by "pacer", not by "teams").
const GENERIC_NAME_WORDS = new Set([
  "team", "teams", "app", "apps", "software", "platform", "platforms", "health",
  "fitness", "wellness", "wellbeing", "challenge", "challenges", "group", "labs",
  "cloud", "tech", "digital", "online", "solutions", "systems", "global",
  "company", "business", "work", "works", "with", "your", "from", "plus", "club",
  "corporate", "employee", "employees", "studio", "media", "network", "smart",
  "search", "analytics", "marketing", "sales", "data", "mobile", "tools",
]);

// A retrieved page at one of these paths means the site sells something.
const VENDOR_PATH_SEGMENTS = new Set([
  "pricing", "plans", "demo", "book-a-demo", "request-demo", "request-a-demo",
  "get-a-demo", "signup", "sign-up", "free-trial", "start-free-trial", "get-started",
]);

/** Distinctive words of a company name that can identify its domain. */
function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 5 && !GENERIC_NAME_WORDS.has(w));
}

function domainLabel(domain: string): string {
  return (registrableDomain(domain).split(".")[0] ?? "").replace(/[^a-z0-9]/g, "");
}

/** True when `label` is the slug, or starts or ends with it ("mypacer" for "pacer"). */
function labelMatches(label: string, slug: string): boolean {
  if (slug.length < 4 || label.length < 4) return false;
  return label === slug || label.startsWith(slug) || label.endsWith(slug);
}

const VENDOR_LABEL_PREFIXES = ["", "get", "try", "use", "the", "my", "go"];
const VENDOR_LABEL_SUFFIXES = ["", "app", "hq", "io", "inc", "online"];

/**
 * Stricter than labelMatches, because list headings also catch plain words
 * ("Budget"): the label must be the name plus at most a stock prefix or suffix.
 */
function vendorLabelMatches(label: string, slug: string): boolean {
  if (slug.length < 4) return false;
  return VENDOR_LABEL_PREFIXES.some((pre) =>
    VENDOR_LABEL_SUFFIXES.some((suf) => label === `${pre}${slug}${suf}`),
  );
}

export type SourceClassifierHints = {
  /** Distinctive words of tracked competitor names. */
  competitorTokens?: string[];
  /** Untracked product names the AI answers list ("**Woliba**"). */
  vendorNames?: string[];
  /** Registrable domains with a pricing / demo / signup page among the retrieved sources. */
  vendorDomains?: Set<string>;
};

export function classifySourceCategory(
  domain: string,
  ownDomain: string | null,
  competitorDomains: Set<string>,
  competitorSlugs: string[],
  hints: SourceClassifierHints = {},
): SourceCategory {
  const reg = registrableDomain(domain);
  if (ownDomain && reg === registrableDomain(ownDomain)) return "own";
  if (competitorDomains.has(reg)) return "competitor";
  const label = domainLabel(domain);
  if (label.length >= 4 && competitorSlugs.some((slug) => label === slug || label.includes(slug))) {
    return "competitor";
  }
  if ((hints.competitorTokens ?? []).some((token) => labelMatches(label, token))) {
    return "competitor";
  }
  if (REVIEW_DOMAINS.has(reg) || REVIEW_LABELS.has(label)) return "review";
  if (COMMUNITY_DOMAINS.has(reg)) return "community";
  // Other companies in the category: their blogs rank "best X apps" lists that
  // put themselves first, so they are not independent coverage.
  if ((hints.vendorNames ?? []).some((name) => vendorLabelMatches(label, slugifyBrand(name)))) {
    return "competitor";
  }
  if (hints.vendorDomains?.has(reg)) return "competitor";
  if (reg.endsWith(".app") || (label.length >= 6 && label.endsWith("app"))) return "competitor";
  return "editorial";
}

/**
 * Builds the classifier for one run: tracked competitor names, aliases and
 * websites, plus vendor signals taken from the run's own answers and sources.
 */
export function buildSourceClassifier(args: {
  calls: CallRow[];
  prompts: PromptRow[];
  brandName: string;
  brandWebsite?: string | null;
  competitorNames: string[];
  competitorAliases?: string[];
  competitorWebsites?: string[];
}): (domain: string) => SourceCategory {
  const ownDomain = normalizeHostname(args.brandWebsite);
  const domainAliases = (args.competitorAliases ?? []).filter((a) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(a.trim()));
  const competitorDomains = new Set<string>(
    [...(args.competitorWebsites ?? []), ...domainAliases]
      .map((u) => normalizeHostname(u))
      .filter((h): h is string => Boolean(h))
      .map(registrableDomain),
  );
  const competitorSlugs = args.competitorNames.map(slugifyBrand).filter((s) => s.length >= 4);
  const competitorTokens = [
    ...args.competitorNames,
    ...(args.competitorAliases ?? []).filter((a) => !domainAliases.includes(a)),
  ].flatMap(nameTokens);

  const vendorNames = discoverUntrackedBrands({
    calls: args.calls,
    prompts: args.prompts,
    brandName: args.brandName,
    competitors: args.competitorNames.map((name) => ({ name })),
    maxResults: 60,
  }).map((b) => b.name);

  const vendorDomains = new Set<string>();
  for (const call of args.calls) {
    if (call.error_code !== null) continue;
    for (const src of parseSearchResults(call.search_results_json)) {
      let url: URL;
      try {
        url = new URL(src.url);
      } catch {
        continue;
      }
      const segments = url.pathname.toLowerCase().split("/").filter(Boolean);
      if (segments.some((seg) => VENDOR_PATH_SEGMENTS.has(seg))) {
        vendorDomains.add(registrableDomain(url.hostname));
      }
    }
  }

  const hints: SourceClassifierHints = { competitorTokens, vendorNames, vendorDomains };
  return (domain) =>
    classifySourceCategory(domain, ownDomain, competitorDomains, competitorSlugs, hints);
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
  const ownNamedKeys = new Set<string>();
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
      // "name" and "url" are matches in the answer text; "grounded_source" is a
      // match in a page the engine retrieved, which the reader never sees.
      if (cit.kind === "name" || cit.kind === "url") {
        ownNamedKeys.add(key);
      }
      const p = promptById.get(cit.prompt_id);
      if (p) promptsCitedSet.add(p.prompt_text);
    } else if (competitorCitedKeys.has(cit.brand)) {
      competitorCitedKeys.get(cit.brand)!.add(key);
    }
  }

  const citedSamples = ownCitedKeys.size;
  const linkedSamples = ownLinkedKeys.size;
  const namedSamples = ownNamedKeys.size;
  const sourceOnlySamples = citedSamples - namedSamples;
  let competitorSampleHits = 0;
  for (const set of competitorCitedKeys.values()) competitorSampleHits += set.size;
  const totalHits = citedSamples + competitorSampleHits;

  return {
    answerCitationRate: samplesTotal > 0 ? citedSamples / samplesTotal : 0,
    linkedCitationRate: samplesTotal > 0 ? linkedSamples / samplesTotal : 0,
    namedInAnswerRate: samplesTotal > 0 ? namedSamples / samplesTotal : 0,
    sourceOnlyRate: samplesTotal > 0 ? sourceOnlySamples / samplesTotal : 0,
    promptCoverage: promptsAll.size > 0 ? promptsCitedSet.size / promptsAll.size : 0,
    promptsCited: promptsCitedSet.size,
    promptsTotal: promptsAll.size,
    shareOfVoice: totalHits > 0 ? citedSamples / totalHits : 0,
    samplesTotal,
    citedSamples,
    linkedSamples,
    namedSamples,
    sourceOnlySamples,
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
  verificationState?: SourceVerificationState;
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
      const verifyNote =
        args.verificationState === "verified_absent"
          ? `${args.brandName} was confirmed absent in the live page body`
          : `${args.brandName} was not detected in the source metadata`;
      return `Cited in ${share} with ${comps} present and ${verifyNote}. Verify your ${args.domain} category placement, keep pricing/features current, and build verified customer reviews mentioning your core use cases.`;
    }
    return `High-authority review source (${share}) where ${args.brandName} ${args.verificationState === "verified_present" ? "is verified in the page body" : "already appears"}. Keep reviews fresh and verify secondary category listings.`;
  }
  if (args.category === "community") {
    if (args.status === "missing") {
      return `Community discussions on ${args.domain} appeared in ${share} (${comps} referenced${args.verificationState === "verified_absent" ? `, ${args.brandName} confirmed absent on page` : ""}). Participate authentically in active buyer threads and ensure current product docs answer the exact caveats raised there.`;
    }
    return `Community source (${share}) referencing ${args.brandName}. Check the response excerpts for outdated caveats or stale pricing claims.`;
  }
  if (args.status === "missing") {
    const verifyNote =
      args.verificationState === "verified_absent"
        ? `${args.brandName} confirmed absent on the live page`
        : `${args.brandName} not detected`;
    return `Third-party editorial page cited in ${share} (${comps} surfaced, ${verifyNote}). Pitch the author/editor with verified differentiators, current pricing, and a clear comparison summary.`;
  }
  return `Third-party editorial page (${share}) where ${args.brandName} ${args.verificationState === "verified_present" ? "is verified in the live page body" : "is already detected"}. Monitor quarterly so your description stays accurate.`;
}

function canonicalSourceUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/$/, "") || "/"}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

export function extractSourceAnatomy(args: {
  calls: CallRow[];
  citations: CitationRow[];
  prompts: PromptRow[];
  brandName: string;
  brandWebsite?: string | null;
  competitorNames: string[];
  competitorAliases?: string[];
  competitorWebsites?: string[];
  sourceChecks?: SourcePageCheck[];
  maxSources?: number;
}): SourceAnatomy {
  const okCalls = args.calls.filter((c) => c.error_code === null);
  const totalAnswers = okCalls.length;
  const promptById = new Map(args.prompts.map((p) => [p.prompt_id, p]));
  const classify = buildSourceClassifier(args);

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

      const category = classify(resolved.domain);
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

  const checkByExactUrl = new Map<string, SourcePageCheck>();
  const checkByCanonical = new Map<string, SourcePageCheck>();
  for (const check of args.sourceChecks ?? []) {
    checkByExactUrl.set(check.sourceUrl, check);
    checkByCanonical.set(canonicalSourceUrl(check.sourceUrl), check);
  }

  const maxSources = args.maxSources ?? 15;
  const topSources: SourceSummary[] = [...buckets.values()]
    .sort((a, b) => b.answerKeys.size - a.answerKeys.size || a.domain.localeCompare(b.domain))
    .slice(0, maxSources)
    .map((b) => {
      const check =
        checkByExactUrl.get(b.url) ?? checkByCanonical.get(canonicalSourceUrl(b.url));
      let ownPresent = b.ownPresent;
      const compSet = new Set(b.competitors);
      let verification: SourceSummary["verification"];

      if (check && b.category !== "own" && b.category !== "competitor") {
        for (const comp of check.competitorsMentioned) compSet.add(comp);
        if (check.brandMentioned === true) {
          ownPresent = true;
          verification = {
            state: "verified_present",
            httpStatus: check.httpStatus,
            excerpt: check.excerpt,
            errorReason: null,
            checkedAt: check.checkedAt,
          };
        } else if (check.brandMentioned === false) {
          ownPresent = false;
          verification = {
            state: "verified_absent",
            httpStatus: check.httpStatus,
            excerpt: check.excerpt,
            errorReason: null,
            checkedAt: check.checkedAt,
          };
        } else {
          verification = {
            state: "unverifiable",
            httpStatus: check.httpStatus,
            excerpt: null,
            errorReason: check.errorReason,
            checkedAt: check.checkedAt,
          };
        }
      }

      const status: SourceStatus =
        b.category === "own"
          ? "own"
          : b.category === "competitor"
            ? "competitor"
            : ownPresent
              ? "present"
              : "missing";
      const competitorsPresent = [...compSet].sort();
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
        ownPresent,
        status,
        verification,
        guidance: buildSourceGuidance({
          category: b.category,
          status,
          domain: b.domain,
          answersCiting: b.answerKeys.size,
          totalAnswers,
          competitorsPresent,
          brandName: args.brandName,
          verificationState: verification?.state,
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
  competitorAliases?: string[];
  competitorWebsites?: string[];
  previousRates?: CitationRate[];
}): QuestionSummary[] {
  const promptById = new Map(args.prompts.map((p) => [p.prompt_id, p]));
  const classify = buildSourceClassifier(args);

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
    const queryAgg = new Map<string, { query: string; providers: Set<string>; count: number }>();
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

      const searchQueries = parseSearchQueries(call.search_queries_json);
      for (const q of searchQueries) {
        const qKey = q.toLowerCase();
        let entry = queryAgg.get(qKey);
        if (!entry) {
          entry = { query: q, providers: new Set(), count: 0 };
          queryAgg.set(qKey, entry);
        }
        entry.providers.add(provider);
        entry.count += 1;
      }

      const rawSources = parseSearchResults(call.search_results_json);
      const sources = rawSources
        .map((src) => {
          const resolved = resolveSourceDomain(src);
          if (resolved.domain === "google-grounding") return null;
          const cat = classify(resolved.domain);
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
        searchQueries,
        sources,
      });
    }

    const prevRate = prevRateByQuestion.get(promptText);
    const deltaPts = prevRate === undefined ? null : Math.round((brandRate - prevRate) * 100);
    const searchQueries: SearchFanoutQuery[] = [...queryAgg.values()]
      .sort((a, b) => b.count - a.count || a.query.localeCompare(b.query))
      .slice(0, 8)
      .map((entry) => ({
        query: entry.query,
        providers: [...entry.providers].sort(),
        count: entry.count,
      }));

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
      searchQueries,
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

function slugifyForPath(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function matchCompetitorForDomain(
  domain: string,
  competitorNames: string[],
  competitorWebsites: string[],
): string | null {
  const reg = registrableDomain(domain);
  for (let i = 0; i < competitorWebsites.length; i++) {
    const h = normalizeHostname(competitorWebsites[i]);
    if (h && registrableDomain(h) === reg && competitorNames[i]) {
      return competitorNames[i]!;
    }
  }
  const label = reg.split(".")[0] ?? "";
  for (const name of competitorNames) {
    const slug = slugifyBrand(name);
    if (slug.length >= 4 && (label === slug || label.includes(slug))) {
      return name;
    }
  }
  return null;
}

/**
 * Diff the latest run's citations against the previous run to produce Weekly
 * Rival Notes: brand-new competitor pages cited by AI, new third-party
 * listicles/reviews picking up rivals, and competitor share-rate movers.
 * Pure computation — $0 extra LLM cost.
 */
export function computeRivalNotes(args: {
  latestCalls: CallRow[];
  latestCitations: CitationRow[];
  latestPrompts: PromptRow[];
  previousCalls?: CallRow[] | null;
  previousCitations?: CitationRow[] | null;
  previousPrompts?: PromptRow[] | null;
  brandName: string;
  brandWebsite?: string | null;
  competitorNames: string[];
  competitorAliases?: string[];
  competitorWebsites?: string[];
  maxPages?: number;
}): RivalNotes {
  if (!args.previousCalls || args.previousCalls.length === 0) {
    return {
      comparedToRun: false,
      newCompetitorPages: [],
      newThirdPartyGains: [],
      competitorMovers: [],
      summaryBullets: [],
    };
  }

  const latestAnatomy = extractSourceAnatomy({
    calls: args.latestCalls,
    citations: args.latestCitations,
    prompts: args.latestPrompts,
    brandName: args.brandName,
    brandWebsite: args.brandWebsite,
    competitorNames: args.competitorNames,
    competitorAliases: args.competitorAliases,
    competitorWebsites: args.competitorWebsites,
    maxSources: 100,
  });

  const prevAnatomy = extractSourceAnatomy({
    calls: args.previousCalls,
    citations: args.previousCitations ?? [],
    prompts: args.previousPrompts ?? [],
    brandName: args.brandName,
    brandWebsite: args.brandWebsite,
    competitorNames: args.competitorNames,
    competitorAliases: args.competitorAliases,
    competitorWebsites: args.competitorWebsites,
    maxSources: 200,
  });

  const prevKeys = new Set(prevAnatomy.topSources.map((s) => s.key));
  const prevUrls = new Set(prevAnatomy.topSources.map((s) => canonicalSourceUrl(s.url)));
  const maxPages = args.maxPages ?? 5;
  const competitorWebsites = args.competitorWebsites ?? [];

  const newCompetitorPages: RivalPageGain[] = [];
  const newThirdPartyGains: RivalThirdPartyGain[] = [];

  for (const src of latestAnatomy.topSources) {
    const existed = prevKeys.has(src.key) || prevUrls.has(canonicalSourceUrl(src.url));
    if (existed) continue;

    if (src.category === "competitor" && newCompetitorPages.length < maxPages) {
      // The page's own domain says whose page it is. competitorsPresent also
      // lists every rival named in the answers that cited it, alphabetically,
      // so taking its first entry could credit one rival's page to another.
      const comp =
        matchCompetitorForDomain(src.domain, args.competitorNames, competitorWebsites) ??
        src.competitorsPresent[0] ??
        src.domain;
      newCompetitorPages.push({
        url: src.url,
        domain: src.domain,
        displayPath: src.displayPath,
        title: src.title,
        competitor: comp,
        providers: src.providers,
        answersCiting: src.answersCiting,
        isComparisonPage: isComparisonPath(`${src.displayPath} ${src.title ?? ""}`),
      });
    } else if (
      (src.category === "editorial" || src.category === "review" || src.category === "community") &&
      src.status === "missing" &&
      src.competitorsPresent.length > 0 &&
      newThirdPartyGains.length < maxPages
    ) {
      newThirdPartyGains.push({
        url: src.url,
        domain: src.domain,
        displayPath: src.displayPath,
        title: src.title,
        category: src.category,
        competitorsPresent: src.competitorsPresent,
        providers: src.providers,
        answersCiting: src.answersCiting,
      });
    }
  }

  // Sort comparison pages to the top of newCompetitorPages
  newCompetitorPages.sort(
    (a, b) =>
      Number(b.isComparisonPage) - Number(a.isComparisonPage) ||
      b.answersCiting - a.answersCiting,
  );

  // Competitor rate movers across the two runs
  const rateFor = (calls: CallRow[], citations: CitationRow[], compName: string): number => {
    const ok = calls.filter((c) => c.error_code === null);
    if (ok.length === 0) return 0;
    const validKeys = new Set(ok.map((c) => `${c.run_id}|${c.prompt_id}|${c.sample_index}`));
    const hitKeys = new Set<string>();
    for (const cit of citations) {
      if (cit.brand !== compName) continue;
      const k = `${cit.run_id}|${cit.prompt_id}|${cit.sample_index}`;
      if (validKeys.has(k)) hitKeys.add(k);
    }
    return hitKeys.size / ok.length;
  };

  const competitorMovers: CompetitorMover[] = args.competitorNames
    .map((name) => {
      const previousRate = rateFor(args.previousCalls!, args.previousCitations ?? [], name);
      const latestRate = rateFor(args.latestCalls, args.latestCitations, name);
      const deltaPts = Math.round((latestRate - previousRate) * 100);
      return { name, previousRate, latestRate, deltaPts };
    })
    .filter((m) => Math.abs(m.deltaPts) >= 3)
    .sort((a, b) => b.deltaPts - a.deltaPts);

  const summaryBullets: string[] = [];
  for (const page of newCompetitorPages.slice(0, 2)) {
    const pathLabel = page.displayPath === "/" ? page.domain : `${page.domain}${page.displayPath}`;
    const kindNote = page.isComparisonPage ? " comparison page" : " page";
    summaryBullets.push(
      `${page.competitor} gained a newly cited${kindNote} (${pathLabel}), picked up by ${page.providers.join(", ")} in ${page.answersCiting} answer${page.answersCiting === 1 ? "" : "s"}.`,
    );
  }
  for (const third of newThirdPartyGains.slice(0, 2)) {
    const pathLabel = third.displayPath === "/" ? third.domain : `${third.domain}${third.displayPath}`;
    summaryBullets.push(
      `New third-party source citing ${third.competitorsPresent.join(", ")} without ${args.brandName}: ${pathLabel} (${third.providers.join(", ")}).`,
    );
  }
  if (competitorMovers[0] && competitorMovers[0].deltaPts > 0) {
    const m = competitorMovers[0];
    summaryBullets.push(
      `${m.name} rose +${m.deltaPts} pts since last run (${Math.round(m.previousRate * 100)}% -> ${Math.round(m.latestRate * 100)}%).`,
    );
  }

  return {
    comparedToRun: true,
    newCompetitorPages,
    newThirdPartyGains,
    competitorMovers,
    summaryBullets: summaryBullets.slice(0, 4),
  };
}

const QUESTION_STOPWORDS = new Set([
  "what", "which", "where", "when", "with", "that", "this", "your", "their", "there",
  "from", "into", "about", "does", "should", "would", "could", "have", "will", "than",
  "them", "they", "these", "those", "some", "most", "more", "very", "really", "good",
  "great", "2025", "2026", "2027", "how", "can", "why", "who", "are", "for", "the", "and",
  "you", "any", "get",
]);
const COMPARISON_WORDS = new Set(["vs", "versus", "alternative", "alternatives", "compare", "comparison", "competitor", "competitors"]);

function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function pathWords(url: string): string[] {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // already a path
  }
  return path.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);
}

/**
 * A page on the brand's own site that already covers a comparison with
 * `rivalName` (its path names the rival and says vs / alternative / compare).
 */
export function findOwnComparisonPage(ownPages: string[], rivalName: string): string | null {
  const rivalWords = [slugifyBrand(rivalName), ...nameTokens(rivalName)].map(stem);
  for (const page of ownPages) {
    const words = pathWords(page);
    const joined = words.join("");
    const namesRival = rivalWords.some((w) => w.length >= 4 && (words.includes(w) || joined.includes(w)));
    if (namesRival && words.some((w) => COMPARISON_WORDS.has(w) || COMPARISON_WORDS.has(`${w}s`))) {
      return page;
    }
  }
  return null;
}

/**
 * A page on the brand's own site whose path already covers most of a buyer
 * question ("/resources/best-step-challenge-apps-for-companies" for "best step
 * challenge apps for companies"). Needs 60% of the question's keywords, and
 * at least three of them.
 */
export function findOwnPageForQuestion(ownPages: string[], question: string): string | null {
  const keywords = [
    ...new Set(
      question
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !QUESTION_STOPWORDS.has(w))
        .map(stem),
    ),
  ];
  if (keywords.length < 2) return null;
  let best: { page: string; score: number } | null = null;
  for (const page of ownPages) {
    const words = new Set(pathWords(page));
    const hits = keywords.filter((k) => words.has(k)).length;
    const score = hits / keywords.length;
    if (hits >= Math.min(3, keywords.length) && score >= 0.6 && (!best || score > best.score)) {
      best = { page, score };
    }
  }
  return best?.page ?? null;
}

function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return url;
  }
}

export function buildActionPlan(args: {
  questions: QuestionSummary[];
  sourceAnatomy: SourceAnatomy;
  brandName: string;
  brandWebsite?: string | null;
  crawlFindings?: CrawlFindingBrief[];
  rivalNotes?: RivalNotes | null;
  maxActions?: number;
  /** URLs of the brand's own site (from its sitemap), so actions can say
   *  "improve this page" instead of "publish a new one". */
  ownPages?: string[];
}): ActionItem[] {
  const actions: ActionItem[] = [];
  const ownPages = args.ownPages ?? [];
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
  // Only pages that list or compare products: there is nothing to "get listed"
  // on in a news story or a how-to guide.
  const missingEditorial = args.sourceAnatomy.topSources.filter(
    (s) =>
      s.category === "editorial" &&
      s.status === "missing" &&
      isListOrReviewPage(`${s.url} ${s.displayPath} ${s.title ?? ""}`),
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

  // 4b. Concrete /vs/ comparison page gap action when rivals win comparison/alternatives
  //     prompts or have a /vs/ comparison page cited while our site does not.
  const ownHasComparisonCited = args.sourceAnatomy.topSources.some(
    (s) => s.category === "own" && isComparisonPath(`${s.displayPath} ${s.title ?? ""}`),
  );
  const compComparisonSources = args.sourceAnatomy.topSources.filter(
    (s) => s.category === "competitor" && isComparisonPath(`${s.displayPath} ${s.title ?? ""}`),
  );
  const compComparisonQuestions = args.questions.filter(
    (q) =>
      (q.intent === "Comparison" || q.intent === "Alternatives") &&
      q.outcome === "losing" &&
      q.leader !== null,
  );
  const coveredQuestionKeys = new Set<string>();

  if (!ownHasComparisonCited && actions.length < maxActions) {
    const topCompQ = compComparisonQuestions[0];
    const topCompSrc = compComparisonSources[0];
    const rivalName =
      topCompQ?.leader?.name ??
      topCompSrc?.competitorsPresent[0] ??
      args.rivalNotes?.newCompetitorPages.find((p) => p.isComparisonPage)?.competitor ??
      null;

    if (rivalName) {
      const vsSlug = slugifyForPath(rivalName);
      const targetUrl = `${site}/vs/${vsSlug}`;
      const rivalQuestions = compComparisonQuestions.filter((q) => q.leader?.name === rivalName);
      for (const q of rivalQuestions) coveredQuestionKeys.add(q.key);
      const fanoutList = [
        ...new Set(rivalQuestions.flatMap((q) => q.searchQueries.map((sq) => sq.query))),
      ].slice(0, 4);
      const gapPts = topCompQ ? Math.round(topCompQ.gapScore * 100) : null;
      const citedUrls = compComparisonSources
        .filter((s) => s.competitorsPresent.includes(rivalName) || s.domain.includes(slugifyBrand(rivalName)))
        .map((s) => s.url)
        .slice(0, 3);
      const existingPage = findOwnComparisonPage(ownPages, rivalName);

      if (existingPage) {
        const pageLabel = displayUrl(existingPage);
        actions.push({
          key: `onsite-vs:${vsSlug}`,
          priority: actions.length + 1,
          bucket: "On-Site",
          impact: gapPts !== null
            ? `Closes ${gapPts}-pt comparison gap vs ${rivalName}`
            : `Counters ${rivalName}'s cited comparison page`,
          title: `Improve your existing ${rivalName} comparison page (${pageLabel})`,
          summary: `${site} already has ${pageLabel}, but no AI answer in this run cited it${topCompSrc ? `, while ${topCompSrc.domain}${topCompSrc.displayPath} was cited in ${topCompSrc.answersCiting}/${topCompSrc.totalAnswers} answers` : ""}. Make it easier to find and to quote instead of publishing a new page.`,
          evidence: [
            rivalQuestions.length > 0
              ? `Questions to answer: ${rivalQuestions.slice(0, 2).map((q) => `"${q.promptText}"`).join(" · ")}`
              : null,
            topCompSrc ? `Competitor page cited: ${topCompSrc.domain}${topCompSrc.displayPath}` : null,
            fanoutList.length > 0 ? `Live AI search queries: ${fanoutList.join(" · ")}` : null,
          ]
            .filter(Boolean)
            .join(" | "),
          urls: [existingPage, ...citedUrls].slice(0, 3),
          outreach: null,
          agentPrompt: `Improve the existing comparison page at ${existingPage} (${args.brandName} vs ${rivalName}) so AI search engines cite it. Check and fix: (1) it is server-rendered and returns 200 to bots, with a canonical tag pointing at itself, (2) the opening paragraph answers in 2 sentences who should pick ${args.brandName} and who should pick ${rivalName}, (3) an HTML feature & pricing comparison table with dated facts, (4) FAQPage JSON-LD answering: ${rivalQuestions.slice(0, 3).map((q) => `"${q.promptText}"`).join(", ") || `"Is ${args.brandName} better than ${rivalName}?"`}${fanoutList.length > 0 ? `, (5) the exact search terms AI engines ran: ${fanoutList.join(", ")}` : ""}, and (6) links to it from the footer and pricing/features navigation so crawlers reach it in <=2 clicks.`,
        });
      } else actions.push({
        key: `onsite-vs:${vsSlug}`,
        priority: actions.length + 1,
        bucket: "On-Site",
        impact: gapPts !== null
          ? `Closes ${gapPts}-pt comparison gap vs ${rivalName}`
          : `Counters ${rivalName}'s cited comparison page`,
        title: `Publish a dedicated ${targetUrl} comparison page (${args.brandName} vs ${rivalName})`,
        summary: topCompSrc
          ? `AI engines are already citing ${topCompSrc.domain}${topCompSrc.displayPath} (${topCompSrc.answersCiting}/${topCompSrc.totalAnswers} answers) while ${site} has no cited /vs/ page for ${rivalName}.`
          : `${rivalName} leads on ${rivalQuestions.length || 1} high-intent comparison/alternatives question${rivalQuestions.length === 1 ? "" : "s"} (${Math.round((topCompQ?.brandRate ?? 0) * 100)}% vs ${Math.round((topCompQ?.leader?.rate ?? 0) * 100)}%) and ${site} has no cited comparison page.`,
        evidence: [
          rivalQuestions.length > 0
            ? `Questions to answer: ${rivalQuestions.slice(0, 2).map((q) => `"${q.promptText}"`).join(" · ")}`
            : null,
          topCompSrc ? `Competitor page cited: ${topCompSrc.domain}${topCompSrc.displayPath}` : null,
          fanoutList.length > 0 ? `Live AI search queries: ${fanoutList.join(" · ")}` : null,
        ]
          .filter(Boolean)
          .join(" | "),
        urls: citedUrls,
        outreach: null,
        agentPrompt: `Create a server-rendered comparison page at https://${targetUrl} comparing ${args.brandName} vs ${rivalName}. Requirements: (1) H1 "${args.brandName} vs ${rivalName}: honest side-by-side comparison", (2) direct 2-sentence summary in the opening paragraph stating who should pick ${args.brandName} and who should pick ${rivalName}, (3) scannable HTML feature & pricing comparison table with dated 2026 facts, (4) FAQPage JSON-LD answering: ${rivalQuestions.slice(0, 3).map((q) => `"${q.promptText}"`).join(", ") || `"Is ${args.brandName} better than ${rivalName}?"`}${fanoutList.length > 0 ? `, (5) naturally cover the exact search terms AI engines ran: ${fanoutList.join(", ")}` : ""}, and link it from your footer and pricing/features navigation so crawlers reach it in <=2 clicks.`,
      });
    }
  }

  // 5. Top losing buyer questions -> concrete on-site decision/comparison pages (deduplicated by question!)
  const losingQuestions = args.questions.filter(
    (q) => q.outcome === "losing" && !coveredQuestionKeys.has(q.key),
  );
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
    const fanoutTerms = q.searchQueries.slice(0, 4).map((sq) => sq.query);
    const existingPage =
      (q.intent === "Comparison" || q.intent === "Alternatives") && leader
        ? findOwnComparisonPage(ownPages, leader.name) ?? findOwnPageForQuestion(ownPages, q.promptText)
        : findOwnPageForQuestion(ownPages, q.promptText);

    if (existingPage) {
      const pageLabel = displayUrl(existingPage);
      actions.push({
        key: `onsite:${q.promptText.toLowerCase().slice(0, 60)}`,
        priority: actions.length + 1,
        bucket: q.intent === "Reputation" ? "Positioning" : "On-Site",
        impact: `Closes ${gapPts}-pt gap (${Math.round(q.brandRate * 100)}% vs ${leader ? `${leader.name} ${Math.round(leader.rate * 100)}%` : "rivals"})`,
        title: `Improve your existing page ${pageLabel} for "${q.promptText.length > 60 ? q.promptText.slice(0, 57) + "…" : q.promptText}"`,
        summary: `${site} already has a page on this question, but ${leader ? `${leader.name} leads at ${Math.round(leader.rate * 100)}%` : "competitors lead"} while ${args.brandName} appears in ${Math.round(q.brandRate * 100)}% of samples${missingProviders.length ? ` (0% on ${missingProviders.join(", ")})` : ""}.${topSource ? ` AI engines retrieved ${topSource.domain} instead.` : ""}`,
        evidence: `Buyer question (${q.intent}): "${q.promptText}" · ${q.samplesTotal} samples across ${Object.keys(q.perProvider).length} providers.${fanoutTerms.length > 0 ? ` AI searched: ${fanoutTerms.join(" · ")}.` : ""}`,
        urls: topSource ? [existingPage, topSource.url] : [existingPage],
        outreach: null,
        agentPrompt: `Improve the existing page at ${existingPage} so it directly answers the buyer question "${q.promptText}" and AI search engines cite it. Check and fix: (1) server-rendered, 200 for bots, self-canonical, (2) a direct 2-sentence answer in the opening paragraph, (3) an HTML comparison table against ${leader?.name ?? "category alternatives"} covering pricing, setup and core criteria, (4) dated first-party evidence and FAQPage JSON-LD, (5) linked within 2 clicks from the homepage.${fanoutTerms.length > 0 ? ` Cover the search terms AI engines ran for this question: ${fanoutTerms.join(", ")}.` : ""}`,
      });
      continue;
    }

    actions.push({
      key: `onsite:${q.promptText.toLowerCase().slice(0, 60)}`,
      priority: actions.length + 1,
      bucket: q.intent === "Reputation" ? "Positioning" : "On-Site",
      impact: `Closes ${gapPts}-pt gap (${Math.round(q.brandRate * 100)}% vs ${leader ? `${leader.name} ${Math.round(leader.rate * 100)}%` : "rivals"})`,
      title: q.intent === "Comparison" && leader
        ? `Publish a server-rendered ${args.brandName} vs ${leader.name} comparison page on ${site}`
        : `Ship a dedicated decision page on ${site} answering "${q.promptText.length > 60 ? q.promptText.slice(0, 57) + "…" : q.promptText}"`,
      summary: `${leader ? `${leader.name} leads at ${Math.round(leader.rate * 100)}%` : "Competitors lead"} while ${args.brandName} appears in ${Math.round(q.brandRate * 100)}% of samples${missingProviders.length ? ` (0% on ${missingProviders.join(", ")})` : ""}.${topSource ? ` AI engines specifically retrieved ${topSource.domain} on this question.` : ""}`,
      evidence: `Buyer question (${q.intent}): "${q.promptText}" · ${q.samplesTotal} samples across ${Object.keys(q.perProvider).length} providers.${fanoutTerms.length > 0 ? ` AI searched: ${fanoutTerms.join(" · ")}.` : ""}`,
      urls: topSource ? [topSource.url] : [],
      outreach: null,
      agentPrompt: `Create or update a server-rendered decision page on ${site} directly answering the buyer question "${q.promptText}". Requirements: (1) direct 2-sentence answer in the opening paragraph, (2) scannable HTML comparison table against ${leader?.name ?? "category alternatives"} covering pricing, setup, compliance, and core criteria, (3) dated first-party evidence & FAQPage JSON-LD, (4) linked within 2 clicks from the homepage.${fanoutTerms.length > 0 ? ` Live search terms AI engines ran for this question: ${fanoutTerms.join(", ")}.` : ""}`,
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
