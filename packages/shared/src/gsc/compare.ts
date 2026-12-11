// Compare a page with the Google results that rank above it.
//
// "Your page dropped" is only half an answer. For the few searches the
// insights flag, a sync also asks a search-results provider who ranks for
// the search, fetches the pages above the customer's, and stores what they
// are (roundups, app-store listings, community threads, ordinary pages) and,
// where a page can be read, what it has that the customer's page doesn't:
// sections, length, a comparison table, an FAQ. Everything here is counted,
// never written by a model.
//
// Google often returns a redirect link in place of a result's address. The
// site is then taken from the result's breadcrumb and the page is not
// fetched: what kind of result it is still counts, its content does not.
//
// Headings and titles come from other people's pages, so they are untrusted
// text: one line, capped, and only ever quoted.

import { z } from "zod";
import { cleanQuery, similarity, tokens } from "./insights";
import { extractPageContent, fetchHtml, propertyHost, type HostResolver, type PageContent } from "./page-check";

export type SerpResult = {
  position: number;
  url: string;
  domain: string;
  title: string;
  /** False when url is not the page's real address and must not be fetched. Default true. */
  fetchable?: boolean;
  /**
   * For a result whose address is hidden: the start of its last path
   * segment, read from the breadcrumb ("master-your-step-chall"). Enough to
   * find the page in the site's sitemap.
   */
  pathHint?: string;
};

export type ResultKind = "roundup" | "store" | "community" | "page";
/** Returns the organic results for a search, best first. country is Search Console's ISO-3 code. */
export type SerpProvider = (query: string, opts?: { country?: string | null }) => Promise<SerpResult[]>;

/**
 * DataForSEO location code and language for the countries we look results
 * up in. Anything else falls back to the United States in English.
 */
export const SERP_MARKETS: Record<string, { location: number; language: string }> = {
  usa: { location: 2840, language: "en" },
  gbr: { location: 2826, language: "en" },
  can: { location: 2124, language: "en" },
  aus: { location: 2036, language: "en" },
  irl: { location: 2372, language: "en" },
  nzl: { location: 2554, language: "en" },
  ind: { location: 2356, language: "en" },
  sgp: { location: 2702, language: "en" },
  zaf: { location: 2710, language: "en" },
  deu: { location: 2276, language: "de" },
  aut: { location: 2040, language: "de" },
  fra: { location: 2250, language: "fr" },
  esp: { location: 2724, language: "es" },
  mex: { location: 2484, language: "es" },
  ita: { location: 2380, language: "it" },
  nld: { location: 2528, language: "nl" },
  bra: { location: 2076, language: "pt" },
  swe: { location: 2752, language: "sv" },
};

export function serpMarket(country: string | null | undefined): { location: number; language: string; country: string } {
  const key = (country ?? "").toLowerCase();
  return SERP_MARKETS[key] ? { ...SERP_MARKETS[key]!, country: key } : { ...SERP_MARKETS.usa!, country: "usa" };
}

export type RankedPage = {
  url: string;
  domain: string;
  title: string;
  position: number;
  kind: ResultKind;
  /** False when the page wasn't or couldn't be fetched; counts below are then zero. */
  ok: boolean;
  words: number;
  hasTable: boolean;
  hasFaq: boolean;
  /**
   * Whether the page's text names the customer's site (its domain name,
   * ignoring spaces and punctuation). Null when the page wasn't read.
   */
  mentionsYou?: boolean | null;
};

export type RankComparison = {
  query: string;
  checkedAt: string;
  /** Country the results are for (ISO-3). Absent on comparisons stored before this existed: United States. */
  country?: string;
  /** Where the customer's site appeared in the fetched results; null when it didn't. */
  ownPosition: number | null;
  own: { url: string; ok: boolean; words: number; hasTable: boolean; hasFaq: boolean };
  /** Other sites' pages ranking above the customer's, best first. */
  above: RankedPage[];
  /** Sections at least two of those pages have that the customer's page doesn't. */
  missingTopics: { heading: string; pages: number }[];
};

export type RankComparisons = Record<string, RankComparison>;

export const COMPARE_MAX_QUERIES = 2;
/** Results above the customer's page that are kept and classified. */
export const COMPARE_MAX_PAGES = 8;
/** Of those, how many are fetched and read. */
export const COMPARE_MAX_READ = 5;
/** A stored comparison is reused for this long before the search is run again. */
export const COMPARE_REUSE_MS = 6.5 * 24 * 60 * 60 * 1000;

const ROUNDUP = /\b(best|top)\b[^|:]*\b(\d+|apps?|tools?|software|platforms?|services?|products?|alternatives?)\b|\b\d+\s+(best|top)\b|\balternatives\b/i;

/** Headings every page has; never a topic gap. */
const GENERIC = new Set(
  [
  "conclusion", "faq", "faqs", "frequently asked question", "related post", "related article", "table content",
  "share", "author", "get started", "contact", "final thought", "summary", "introduction", "overview", "leave reply",
  "comment", "read more", "you might also like", "newsletter", "subscribe", "sign up", "resource", "reference", "key takeaway",
].map((h) => [...tokens(h)].sort().join(" ")),
);

export function isRoundupTitle(title: string): boolean {
  return ROUNDUP.test(title);
}

const STORES = ["play.google.com", "apps.apple.com", "chromewebstore.google.com", "appbrain.com", "apkpure.com", "microsoft.com/store"];
const COMMUNITY = ["facebook.com", "reddit.com", "quora.com", "youtube.com", "x.com", "twitter.com", "linkedin.com", "tiktok.com", "instagram.com", "pinterest.com"];

const SITEMAP_CHILDREN = 6;
/** Minimum overlap between a URL's last path segment and the result's title to try that URL. */
const TITLE_MATCH_MIN = 0.35;

/** Share of the search result's title words found in the page's own title. */
function titleCoverage(resultTitle: string, pageTitle: string): number {
  const want = tokens(resultTitle.split("|")[0]!.replace(/(\.{3}|…)\s*$/, ""));
  const have = tokens(pageTitle);
  if (want.size === 0) return 0;
  let hit = 0;
  for (const t of want) if (have.has(t)) hit++;
  return hit / want.size;
}

/**
 * Candidate addresses for a result whose address Google hid, best first,
 * from the site's sitemap: a URL whose path starts with the breadcrumb's
 * slug prefix when exactly one does, then the URLs whose last path segment
 * best matches the result's title. Candidates are guesses; the caller must
 * confirm one by fetching it (see confirmHiddenPage).
 */
export async function resolveHiddenUrl(args: {
  domain: string;
  title: string;
  pathHint?: string;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
}): Promise<string[]> {
  const host = args.domain.toLowerCase().replace(/^www\./, "");
  const get = async (url: string) => (await fetchHtml(url, host, args.fetchImpl, args.resolve, "xml")).html ?? "";
  const locs = (xml: string) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/gi)].map((m) => m[1]!.replace(/&amp;/g, "&"));

  const robots = await get(`https://${args.domain}/robots.txt`);
  const declared = [...robots.matchAll(/^sitemap:\s*(\S+)/gim)].map((m) => m[1]!).slice(0, 2);
  const roots = declared.length > 0 ? declared : [`https://${args.domain}/sitemap.xml`];
  const urls: string[] = [];
  for (const root of roots) {
    const xml = await get(root);
    let found = locs(xml);
    if (/<sitemapindex/i.test(xml)) {
      // Posts are where roundups live; read those sitemaps first.
      const kids = [...found].sort((x, y) => Number(/post|blog|article/i.test(y)) - Number(/post|blog|article/i.test(x))).slice(0, SITEMAP_CHILDREN);
      found = (await Promise.all(kids.map(get))).flatMap(locs);
    }
    urls.push(...found);
  }
  const pages = new Map<string, string>();
  for (const u of urls) {
    try {
      const parsed = new URL(u);
      pages.set(`${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`, u);
    } catch {
      // not a URL
    }
  }
  const out: string[] = [];
  const hint = args.pathHint?.toLowerCase();
  if (hint && hint.length >= 8) {
    const byHint = [...pages.entries()].filter(([key]) => new URL(key).pathname.split("/").some((seg) => seg.toLowerCase().startsWith(hint)));
    if (byHint.length === 1) out.push(byHint[0]![1]);
  }
  const title = args.title.split("|")[0]!;
  const scored = [...pages.entries()]
    .map(([key, url]) => ({ url, score: similarity((new URL(key).pathname.split("/").filter(Boolean).pop() ?? "").replace(/[-_]/g, " "), title) }))
    .filter((c) => c.score >= TITLE_MATCH_MIN)
    .sort((x, y) => y.score - x.score)
    .slice(0, 3);
  for (const c of scored) if (!out.includes(c.url)) out.push(c.url);
  return out.slice(0, 3);
}

/**
 * Fetch the candidates in order and return the first whose own title
 * matches the search result's title. Null when none does, so a wrong page
 * is never compared.
 */
export async function confirmHiddenPage(args: {
  candidates: string[];
  title: string;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
}): Promise<{ url: string; html: string } | null> {
  for (const url of args.candidates) {
    const page = await fetchHtml(url, null, args.fetchImpl, args.resolve);
    if (page.html === null) continue;
    const pageTitle = page.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    if (titleCoverage(args.title, pageTitle.replace(/&amp;/g, "&")) >= 0.7) return { url: page.finalUrl, html: page.html };
  }
  return null;
}

/** What kind of result this is, from its site and title. */
export function resultKind(domain: string, title: string): ResultKind {
  const d = domain.toLowerCase().replace(/^www\./, "");
  const on = (list: string[]) => list.some((h) => d === h || d.endsWith(`.${h}`));
  if (on(STORES)) return "store";
  if (on(COMMUNITY)) return "community";
  return isRoundupTitle(title) ? "roundup" : "page";
}

function onHost(domain: string, host: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, "");
  return d === host || d.endsWith(`.${host}`);
}

/**
 * Sections that at least two of the pages above have and the customer's
 * page doesn't mention. The search's own words are ignored when matching,
 * since every heading on these pages contains them.
 */
export function missingTopics(args: { query: string; own: PageContent | null; above: PageContent[] }): RankComparison["missingTopics"] {
  const queryTokens = tokens(args.query);
  const ownTokens = tokens(args.own?.text ?? "");
  const reduce = (heading: string): Set<string> => {
    const t = tokens(heading.replace(/^\s*(\d+[.):]?|#\d+)\s*/, ""));
    for (const q of queryTokens) t.delete(q);
    return t;
  };
  type Cluster = { key: string; heading: string; pages: Set<number> };
  const clusters: Cluster[] = [];
  args.above.forEach((page, idx) => {
    for (const raw of page.headings) {
      const heading = cleanQuery(raw, 70);
      const words = heading.split(" ").length;
      if (words > 12) continue;
      // "7. Some Product" is an entry in a list, not a topic a page should cover.
      if (/^\s*(#?\d+\s*[.):-]|\d+\s)/.test(heading)) continue;
      const reduced = reduce(heading);
      if (reduced.size === 0) continue;
      const key = [...reduced].sort().join(" ");
      if (GENERIC.has(key)) continue;
      const match = clusters.find((c) => c.key === key || similarity(c.key, key) >= 0.6);
      if (match) {
        match.pages.add(idx);
        if (heading.length < match.heading.length) match.heading = heading;
      } else {
        clusters.push({ key, heading, pages: new Set([idx]) });
      }
    }
  });
  return clusters
    .filter((c) => c.pages.size >= 2)
    .filter((c) => !c.key.split(" ").every((t) => ownTokens.has(t)))
    .sort((a, b) => b.pages.size - a.pages.size || a.heading.length - b.heading.length)
    .slice(0, 5)
    .map((c) => ({ heading: c.heading, pages: c.pages.size }));
}

/** Does the text name the site? "Step Racers" and "step-racers" both count for stepracers.com. */
function mentions(text: string, host: string): boolean {
  const label = host.split(".")[0]!.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (label.length < 4) return false;
  return text.toLowerCase().replace(/[^a-z0-9]/g, "").includes(label);
}

/** Run one comparison. Throws when the search-results provider fails. */
export async function compareWithRanking(args: {
  query: string;
  /** The customer's best page for the search. */
  ownUrl: string;
  siteUrl: string;
  serp: SerpProvider;
  country?: string | null;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  now?: Date;
}): Promise<RankComparison | null> {
  const host = propertyHost(args.siteUrl);
  if (!host) return null;
  const results = (await args.serp(args.query, { country: args.country })).filter((r) => r.url && r.domain).sort((a, b) => a.position - b.position);
  const ownIdx = results.findIndex((r) => onHost(r.domain, host));
  const pool = (ownIdx === -1 ? results : results.slice(0, ownIdx)).filter((r) => !onHost(r.domain, host));
  // One page per site: a site with two results would otherwise count twice.
  const seen = new Set<string>();
  const picked = pool.filter((r) => (seen.has(r.domain) ? false : (seen.add(r.domain), true))).slice(0, COMPARE_MAX_PAGES);

  const kinds = picked.map((r) => resultKind(r.domain, r.title));
  // Only read pages whose content can be compared with a web page: not
  // store listings or threads, and not results whose address Google hid.
  // A hidden address is looked up in the site's sitemap and confirmed by
  // the page's own title before it counts.
  const candidates = picked
    .map((r, i) => ({ r, i }))
    .filter(({ i }) => kinds[i] === "page" || kinds[i] === "roundup")
    .slice(0, COMPARE_MAX_READ);
  const addresses = new Map<number, string>();
  const html = new Map<number, string>();
  const [ownPage] = await Promise.all([
    fetchHtml(args.ownUrl, host, args.fetchImpl, args.resolve),
    ...candidates.map(async ({ r, i }) => {
      try {
        if (r.fetchable !== false) {
          const page = await fetchHtml(r.url, null, args.fetchImpl, args.resolve);
          if (page.html !== null) html.set(i, page.html);
          return;
        }
        const found = await confirmHiddenPage({
          candidates: await resolveHiddenUrl({ domain: r.domain, title: r.title, pathHint: r.pathHint, fetchImpl: args.fetchImpl, resolve: args.resolve }),
          title: r.title,
          fetchImpl: args.fetchImpl,
          resolve: args.resolve,
        });
        if (found) {
          addresses.set(i, found.url);
          html.set(i, found.html);
        }
      } catch {
        // unreadable: the result is still classified
      }
    }),
  ]);
  const pages = picked.map((_, i) => (html.has(i) ? { html: html.get(i)! } : null));
  const ownContent = ownPage!.html === null ? null : extractPageContent(ownPage!.html);
  const contents = pages.map((p) => (p ? extractPageContent(p.html) : null));

  return {
    query: args.query,
    checkedAt: (args.now ?? new Date()).toISOString(),
    country: serpMarket(args.country).country,
    ownPosition: ownIdx === -1 ? null : results[ownIdx]!.position,
    own: {
      url: args.ownUrl,
      ok: ownContent !== null,
      words: ownContent?.words ?? 0,
      hasTable: ownContent?.hasTable ?? false,
      hasFaq: ownContent?.hasFaq ?? false,
    },
    above: picked.map((r, i) => ({
      url: addresses.get(i) ?? r.url,
      domain: cleanQuery(r.domain.toLowerCase().replace(/^www\./, ""), 80),
      title: cleanQuery(r.title, 120),
      position: r.position,
      kind: kinds[i]!,
      ok: contents[i] !== null,
      words: contents[i]?.words ?? 0,
      hasTable: contents[i]?.hasTable ?? false,
      hasFaq: contents[i]?.hasFaq ?? false,
      mentionsYou: contents[i] ? mentions(contents[i]!.text, host) : null,
    })),
    missingTopics: ownContent ? missingTopics({ query: args.query, own: ownContent, above: contents.filter((c): c is PageContent => c !== null) }) : [],
  };
}

/**
 * Comparisons for the given searches. A stored comparison younger than
 * COMPARE_REUSE_MS is kept, so each search is paid for about once a week.
 * One failed search doesn't lose the others.
 */
export async function compareQueries(args: {
  items: { query: string; page: string }[];
  siteUrl: string;
  serp: SerpProvider;
  previous?: RankComparisons | null;
  country?: string | null;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  now?: Date;
}): Promise<{ comparisons: RankComparisons; warnings: string[] }> {
  const now = args.now ?? new Date();
  const comparisons: RankComparisons = {};
  const warnings: string[] = [];
  for (const item of args.items.slice(0, COMPARE_MAX_QUERIES)) {
    const old = args.previous?.[item.query];
    if (old && old.own.url === item.page && (old.country ?? "usa") === serpMarket(args.country).country && now.getTime() - new Date(old.checkedAt).getTime() < COMPARE_REUSE_MS) {
      comparisons[item.query] = old;
      continue;
    }
    try {
      const c = await compareWithRanking({ ...item, ownUrl: item.page, siteUrl: args.siteUrl, serp: args.serp, country: args.country, fetchImpl: args.fetchImpl, resolve: args.resolve, now });
      if (c) comparisons[item.query] = c;
    } catch (e) {
      warnings.push(`ranking comparison: ${(e as Error).message}`.slice(0, 200));
    }
  }
  return { comparisons, warnings };
}

// ── DataForSEO search results ──────────────────────────────────────────────

const SerpItem = z
  .object({
    type: z.string().nullish(),
    rank_group: z.number().nullish(),
    domain: z.string().nullish(),
    title: z.string().nullish(),
    url: z.string().nullish(),
    breadcrumb: z.string().nullish(),
  })
  .passthrough();
const SerpResponse = z
  .object({
    tasks: z
      .array(
        z
          .object({
            status_code: z.number(),
            status_message: z.string().nullish(),
            result: z.array(z.object({ items: z.array(z.unknown()).nullish() }).passthrough()).nullish(),
          })
          .passthrough(),
      )
      .nullish(),
  })
  .passthrough();

/**
 * Google organic results through DataForSEO (one request per search, under
 * a cent). Uses the same credentials as question research; returns null
 * when they aren't set, and the comparison is then skipped.
 */
export function dataforseoSerpProvider(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): SerpProvider | null {
  const key = env.DATAFORSEO_API_KEY ?? (env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD
    ? Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64")
    : null);
  if (!key) return null;
  return async (query, opts) => {
    const market = serpMarket(opts?.country);
    const res = await fetchImpl("https://api.dataforseo.com/v3/serp/google/organic/live/regular", {
      method: "POST",
      headers: { Authorization: `Basic ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify([{ keyword: query.slice(0, 200), location_code: market.location, language_code: market.language, depth: 20 }]),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`search results provider returned HTTP ${res.status}`);
    const parsed = SerpResponse.safeParse(await res.json());
    const task = parsed.success ? parsed.data.tasks?.[0] : undefined;
    if (!task || task.status_code !== 20000) throw new Error(`search results provider failed (${task?.status_code ?? "bad payload"})`);
    const out: SerpResult[] = [];
    for (const raw of task.result?.[0]?.items ?? []) {
      const item = SerpItem.safeParse(raw);
      if (!item.success || item.data.type !== "organic") continue;
      const { rank_group, domain, title, url, breadcrumb } = item.data;
      if (!rank_group || !domain || !url) continue;
      // A google.com result is Google's own redirect link, not the page.
      // The breadcrumb still starts with the real site.
      if (/(^|\.)google\.com$/i.test(domain) && !/^(play|chromewebstore|support|developers|cloud|workspace)\./i.test(domain)) {
        const site = breadcrumb?.match(/^https?:\/\/([a-z0-9.-]+)/i)?.[1];
        if (!site) continue;
        // "https://x.com › blog › my-post-about-thi..." ends in the start of the page's slug.
        const last = breadcrumb!.split("›").pop()!.trim().replace(/(\.{3}|…)$/, "");
        const pathHint = /^[a-z0-9]+(-[a-z0-9]+)+$/i.test(last) && last.length >= 8 ? last.toLowerCase() : undefined;
        out.push({ position: rank_group, url: `https://${site}/`, domain: site, title: title ?? "", fetchable: false, ...(pathHint ? { pathHint } : {}) });
        continue;
      }
      out.push({ position: rank_group, url, domain, title: title ?? "" });
    }
    return out;
  };
}
