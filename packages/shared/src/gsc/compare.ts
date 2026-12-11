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
// site is then taken from the result's breadcrumb, and the page is looked
// up in that site's sitemap and used only when its own title matches.
//
// Every classification here is a guess from a title or a domain, so the
// advice built on it is worded as what we saw ("we couldn't find your name
// in it"), not as what is true of the page.
//
// Headings and titles come from other people's pages, so they are untrusted
// text: one line, capped, and only ever quoted.

import { z } from "zod";
import { cleanQuery, similarity, tokens } from "./insights";
import { extractPageContent, extractTitle, fetchHtml, propertyHost, type HostResolver, type PageContent } from "./page-check";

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

export type ResultKind = "roundup" | "store" | "community" | "social" | "page";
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
  bel: { location: 2056, language: "nl" },
  che: { location: 2756, language: "de" },
  dnk: { location: 2208, language: "da" },
  fin: { location: 2246, language: "fi" },
  pol: { location: 2616, language: "pl" },
  prt: { location: 2620, language: "pt" },
  arg: { location: 2032, language: "es" },
  col: { location: 2170, language: "es" },
  chl: { location: 2152, language: "es" },
  phl: { location: 2608, language: "en" },
  mys: { location: 2458, language: "en" },
  pak: { location: 2586, language: "en" },
  nga: { location: 2566, language: "en" },
};

/**
 * The market to look results up in. An unknown country (older snapshots)
 * means the United States; a known country we have no market for returns
 * null, and the comparison is skipped: another country's results would
 * give advice about the wrong competitors.
 */
export function serpMarket(country: string | null | undefined): { location: number; language: string; country: string } | null {
  const key = (country ?? "").toLowerCase();
  if (!key) return { ...SERP_MARKETS.usa!, country: "usa" };
  return SERP_MARKETS[key] ? { ...SERP_MARKETS[key]!, country: key } : null;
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
   * Whether the page's text contains the customer's name as a word (see
   * RankComparison.mentionName). Null when the page wasn't read or there
   * was no name long enough to look for.
   */
  mentionsYou?: boolean | null;
};

export type RankComparison = {
  query: string;
  checkedAt: string;
  /** Country the results are for (ISO-3). Absent on comparisons stored before this existed: United States. */
  country?: string;
  /** The name looked for in the pages above: the brand's name, else the site's. */
  mentionName?: string;
  /** Where the customer's site appeared in the fetched results; null when it didn't. */
  ownPosition: number | null;
  own: { url: string; ok: boolean; words: number; hasTable: boolean; hasFaq: boolean };
  /** Other sites' pages ranking above the customer's, best first. */
  above: RankedPage[];
  /** Sections at least two ordinary pages above (not roundups) have that the customer's page doesn't. */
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

/**
 * A roundup's title counts things ("10 best", "top 5") or names a plural
 * category after best/top ("best step challenge apps"). A product's own
 * page ("StepUp - The Best Step Challenge App") and "best practices" do not
 * match. A title alone can't tell an independent list from a competitor's.
 */
const ROUNDUP_COUNT = /\b\d{1,3}\+?\s+(of\s+the\s+)?(best|top|free|leading|great)\b|\b(best|top)\s+\d{1,3}\b/i;
const ROUNDUP_PLURAL = /\b(best|top)\b(?!\s+practices?\b)[^|:–—-]{0,60}?\b(apps|tools|platforms|services|products|alternatives|solutions|trackers|programs|providers|vendors|companies|plugins|extensions|websites|sites|software)\b/i;
const ROUNDUP_ALTERNATIVES = /\b\d{1,3}\+?\s+[^|:]{0,40}\balternatives\b|\balternatives\s+(to|for)\b/i;

/** Headings every page has; never a topic gap. */
const GENERIC = new Set(
  [
    "conclusion", "faq", "faqs", "frequently asked questions", "related posts", "related articles", "table of contents", "contents",
    "share", "author", "about the author", "get started", "contact", "contact us", "final thoughts", "summary", "introduction", "overview",
    "leave a reply", "comments", "read more", "you might also like", "newsletter", "join our newsletter", "subscribe", "sign up",
    "resources", "references", "key takeaways", "recent posts", "popular posts", "latest posts", "categories", "tags", "archives",
    "search", "menu", "about", "about us", "follow us", "related", "privacy", "terms", "product", "products", "company", "support",
    "legal", "features", "solutions", "customers", "testimonials", "what our customers say", "trusted by", "ready to get started",
    "try it free", "start free trial", "book a demo", "footer", "navigation",
  ].map((h) => [...tokens(h)].sort().join(" ")),
);

export function isRoundupTitle(title: string): boolean {
  return ROUNDUP_COUNT.test(title) || ROUNDUP_PLURAL.test(title) || ROUNDUP_ALTERNATIVES.test(title);
}

const STORES = ["play.google.com", "apps.apple.com", "chromewebstore.google.com", "apps.microsoft.com", "appbrain.com", "apkpure.com"];
/** Places where people ask and answer. */
const COMMUNITY = ["reddit.com", "quora.com", "facebook.com", "stackexchange.com", "stackoverflow.com"];
/** Video and social posts: a different format, not a thread to answer in. */
const SOCIAL = ["youtube.com", "tiktok.com", "instagram.com", "pinterest.com", "linkedin.com", "x.com", "twitter.com", "vimeo.com"];

const SITEMAP_CHILDREN = 6;
/** Minimum overlap between a URL's last path segment and the result's title to try that URL. */
const TITLE_MATCH_MIN = 0.35;

const MAX_LOCS = 60_000;

/** Addresses in a sitemap. Plain indexOf, so a malformed file can't make it rescan. */
export function sitemapLocs(xml: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (out.length < MAX_LOCS) {
    const start = xml.indexOf("<loc>", i);
    if (start === -1) break;
    const end = xml.indexOf("</loc>", start + 5);
    if (end === -1) break;
    const raw = xml.slice(start + 5, Math.min(end, start + 5 + 2100)).trim();
    const loc = (raw.startsWith("<![CDATA[") ? raw.slice(9, raw.endsWith("]]>") ? -3 : undefined) : raw).trim().replace(/&amp;/g, "&");
    if (loc && !/\s/.test(loc)) out.push(loc);
    i = end + 6;
  }
  return out;
}
const locs = sitemapLocs;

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

  const robots = await get(`https://${args.domain}/robots.txt`);
  const declared = robots
    .slice(0, 200_000)
    .split("\n")
    .map((line) => /^sitemap:[ \t]*(\S+)/i.exec(line.trim())?.[1])
    .filter((u): u is string => Boolean(u))
    .slice(0, 2);
  const roots = declared.length > 0 ? declared : [`https://${args.domain}/sitemap.xml`];
  const urls: string[] = [];
  for (const root of roots) {
    const xml = await get(root);
    let found = locs(xml);
    if (xml.includes("<sitemapindex")) {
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
    if (titleCoverage(args.title, extractTitle(page.html)) >= 0.7) return { url: page.finalUrl, html: page.html };
  }
  return null;
}

/** What kind of result this is, from its site and title. */
export function resultKind(domain: string, title: string): ResultKind {
  const d = domain.toLowerCase().replace(/^www\./, "");
  const on = (list: string[]) => list.some((h) => d === h || d.endsWith(`.${h}`));
  if (on(STORES)) return "store";
  if (on(COMMUNITY)) return "community";
  if (on(SOCIAL)) return "social";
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
      if (GENERIC.has(key) || /\b(newsletter|subscribe|cookies?|sign ?up|log ?in|follow us|share this|related|recent|popular|trending)\b/i.test(heading)) continue;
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

function plain(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Sites where the second-level name is the host's, not the customer's. */
const HOSTING = /\.(vercel\.app|netlify\.app|github\.io|pages\.dev|web\.app|herokuapp\.com|webflow\.io|framer\.website|wixsite\.com|wordpress\.com|blogspot\.com|substack\.com|myshopify\.com)$/;

/**
 * The one name to look for in other pages: the brand's name, or with none
 * the site's own name (the label before the public suffix). Exactly one, so
 * the advice can quote what was matched. Empty when the name is too short
 * to tell from an ordinary word, or the site sits on a hosting domain.
 */
/** "Acme Inc." is written "Acme" everywhere but the footer. */
export function brandCore(brandName: string): string {
  const core = brandName.trim().replace(/[,\s]+(inc|llc|ltd|limited|gmbh|corp|corporation|co|plc|ag|bv|pty|sas|srl)\.?$/i, "").trim();
  return core.replace(/[^\p{L}\p{N}]/gu, "").length >= 3 ? core : brandName.trim();
}

export function mentionNames(brandName: string | null | undefined, host: string): string[] {
  const brand = plain(brandCore(brandName ?? ""));
  if (brand.replace(/ /g, "").length >= 3) return [brand];
  const h = host.toLowerCase();
  if (HOSTING.test(h)) return [];
  const labels = h.split(".");
  const second = labels.length >= 3 && /^(co|com|org|net|ac|gov)$/.test(labels[labels.length - 2]!) ? labels[labels.length - 3]! : (labels[labels.length - 2] ?? labels[0]!);
  const label = plain(second);
  return label.replace(/ /g, "").length >= 4 ? [label] : [];
}

/**
 * Does the text contain one of the names as a whole word? "Step Racers"
 * and "step-racers" both count for "stepracers". Null with no names.
 */
export function mentionsName(text: string, names: string[]): boolean | null {
  if (names.length === 0) return null;
  const words = plain(text).split(" ");
  const spaced = ` ${words.join(" ")} `;
  const singles = new Set(words);
  const pairs = new Set<string>();
  for (let i = 0; i + 1 < words.length; i++) pairs.add(words[i]! + words[i + 1]!);
  for (const name of names) {
    if (spaced.includes(` ${name} `)) return true;
    const compact = name.replace(/ /g, "");
    if (singles.has(compact) || pairs.has(compact)) return true;
  }
  return false;
}

/** Run one comparison. Throws when the search-results provider fails. */
export async function compareWithRanking(args: {
  query: string;
  /** The customer's best page for the search. */
  ownUrl: string;
  siteUrl: string;
  serp: SerpProvider;
  country?: string | null;
  /** The brand's name, to look for in the pages above. */
  brandName?: string | null;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  now?: Date;
}): Promise<RankComparison | null> {
  const host = propertyHost(args.siteUrl);
  const market = serpMarket(args.country);
  if (!host || !market) return null;
  const names = mentionNames(args.brandName, host);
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
    country: market.country,
    ...(names.length > 0 ? { mentionName: cleanQuery((args.brandName?.trim() && plain(brandCore(args.brandName)) === names[0] ? brandCore(args.brandName) : names[0]!), 60) } : {}),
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
      mentionsYou: contents[i] ? mentionsName(contents[i]!.text, names) : null,
    })),
    // Roundups' headings are mostly the products they list, so sections
    // are compared with ordinary pages only.
    missingTopics: ownContent
      ? missingTopics({ query: args.query, own: ownContent, above: contents.filter((c, i): c is PageContent => c !== null && kinds[i] === "page") })
      : [],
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
  brandName?: string | null;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  now?: Date;
}): Promise<{ comparisons: RankComparisons; warnings: string[] }> {
  const now = args.now ?? new Date();
  const comparisons: RankComparisons = {};
  const warnings: string[] = [];
  const market = serpMarket(args.country);
  if (!market) return { comparisons, warnings };
  for (const item of args.items.slice(0, COMPARE_MAX_QUERIES)) {
    const old = args.previous?.[item.query];
    // A comparison made while the customer's own page couldn't be read is
    // not kept: one bad fetch would hide the content advice for a week.
    if (old && old.own.ok && old.own.url === item.page && (old.country ?? "usa") === market.country && now.getTime() - new Date(old.checkedAt).getTime() < COMPARE_REUSE_MS) {
      comparisons[item.query] = old;
      continue;
    }
    try {
      const c = await compareWithRanking({ ...item, ownUrl: item.page, siteUrl: args.siteUrl, serp: args.serp, country: args.country, brandName: args.brandName, fetchImpl: args.fetchImpl, resolve: args.resolve, now });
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
    if (!market) return [];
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
