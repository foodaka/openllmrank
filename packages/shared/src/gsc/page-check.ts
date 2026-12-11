// Live-page checks for the Search Console insights.
//
// An insight that says "put the search in your title" is only useful when the
// page doesn't already do that. During a sync we fetch the handful of pages
// the insights are about, plus the site's most-clicked pages, and keep the
// few facts the advice depends on: title, H1, opening text, and which of the
// most-clicked pages link to which target. computeGscInsights() reads these;
// with no check stored it falls back to the unverified wording.
//
// Fetching is plain HTTP, no JavaScript rendering: a page that builds its
// title or H1 in the browser reads as "missing" here, so the insight copy
// says "we couldn't find", not "isn't there", whenever the page looked empty.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { GscSnapshot, KeyedRow } from "./snapshot";

export type PageFacts = {
  url: string;
  /** False when the page could not be fetched or wasn't HTML. */
  ok: boolean;
  status: number;
  title: string;
  h1: string[];
  /** Visible text just before and after the first H1. */
  opening: string;
  /** Links to other checked pages on the same site: normalized target and anchor text. */
  links: { to: string; text: string }[];
  /** Visible words in the main content. Absent on checks stored before this existed. */
  words?: number;
  hasTable?: boolean;
  hasFaq?: boolean;
};

/** What a page covers, for comparing it with the pages that outrank it. */
export type PageContent = {
  words: number;
  /** H2 and H3 headings, in order. */
  headings: string[];
  hasTable: boolean;
  hasFaq: boolean;
  /** Main-content text, capped; used for coverage checks and never stored. */
  text: string;
};

export type PageChecks = {
  checkedAt: string;
  /** Keyed by normalizePageUrl(url). */
  pages: Record<string, PageFacts>;
  /** The site's most-clicked pages that were fetched, normalized, most clicks first. */
  hubs: string[];
};

export const PAGE_CHECK_MAX_TARGETS = 10;
export const PAGE_CHECK_HUBS = 5;
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = "openllmrank-pagecheck/1.0 (+https://openllmrank.io)";

/** Same page regardless of www, trailing slash, query or fragment. */
export function normalizePageUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}`;
  } catch {
    return url;
  }
}

/** Hostname a Search Console property covers: sc-domain:x.com or a URL prefix. */
export function propertyHost(siteUrl: string): string | null {
  if (siteUrl.startsWith("sc-domain:")) return siteUrl.slice("sc-domain:".length).toLowerCase() || null;
  try {
    return new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function onProperty(url: URL, host: string): boolean {
  const h = url.hostname.toLowerCase();
  return h === host || h.endsWith(`.${host}`);
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (kind === 6) {
    const v = ip.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") ||
      v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff") || v.startsWith("::ffff:");
  }
  return true;
}

export type HostResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: HostResolver = async (hostname) => {
  if (isIP(hostname)) return [hostname];
  return (await lookup(hostname, { all: true })).map((r) => r.address);
};

/**
 * Only http(s) URLs on standard ports that resolve to public addresses.
 * With a host, also only URLs on that Search Console property; null allows
 * any public site (used for the pages that rank above the customer's).
 * A site owner controls their own DNS, so without this a property could
 * point our server at an internal address.
 */
async function assertFetchable(url: URL, host: string | null, resolve: HostResolver): Promise<void> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("not http(s)");
  if (url.username || url.password) throw new Error("credentials in URL");
  if (url.port && url.port !== "443" && url.port !== "80") throw new Error("non-standard port");
  if (host !== null && !onProperty(url, host)) throw new Error("outside the connected property");
  const addrs = await resolve(url.hostname);
  if (addrs.length === 0 || addrs.some(isPrivateAddress)) throw new Error("not a public address");
}

// ── HTML facts ─────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };

function decode(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
function safeChar(code: number): string {
  return code > 31 && code < 0x10ffff ? String.fromCodePoint(code) : " ";
}
function text(html: string, max: number): string {
  const t = decode(html.replace(/<[^>]*>/g, " ")).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max);
}

/** Pull the facts the insights need out of a page's HTML. Exported for tests. */
export function extractPageFacts(html: string, pageUrl: string, targets: Set<string>): Omit<PageFacts, "url" | "ok" | "status"> {
  const title = text(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "", 300);
  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, " ");
  // Links are read before navigation is stripped: a nav link is still a link.
  const links: PageFacts["links"] = [];
  const self = normalizePageUrl(pageUrl);
  const seen = new Set<string>();
  for (const m of body.matchAll(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    let to: string;
    try {
      to = normalizePageUrl(new URL(decode(m[1] ?? m[2] ?? ""), pageUrl).toString());
    } catch {
      continue;
    }
    if (to === self || !targets.has(to)) continue;
    const anchor = text(m[3] ?? "", 80);
    // Keep each distinct anchor (a page often links the same target from its
    // navigation and its body), a few per target.
    const key = `${to} ${anchor.toLowerCase()}`;
    if (seen.has(key) || links.filter((l) => l.to === to).length >= 4) continue;
    seen.add(key);
    links.push({ to, text: anchor });
  }

  const content = body.replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  const h1 = [...content.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => text(m[1] ?? "", 300)).filter(Boolean).slice(0, 3);
  const first = /<h1\b[^>]*>[\s\S]*?<\/h1>/i.exec(content);
  let opening: string;
  if (first) {
    const before = text(content.slice(0, first.index), 100_000).slice(-150);
    const after = text(content.slice(first.index + first[0].length, first.index + first[0].length + 20_000), 500);
    opening = `${before} ${after}`.trim();
  } else {
    opening = text(content.slice(0, 20_000), 500);
  }
  const c = extractPageContent(html);
  return { title, h1, opening, links, words: c.words, hasTable: c.hasTable, hasFaq: c.hasFaq };
}

/** Headings, length and structure of a page's main content. Exported for tests. */
export function extractPageContent(html: string): PageContent {
  const faqSchema = /"@type"\s*:\s*"FAQPage"/i.test(html);
  const content = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head|nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  const headings = [...content.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi)]
    .map((m) => text(m[1] ?? "", 120))
    .filter(Boolean)
    .slice(0, 80);
  const body = text(content, 60_000);
  const questions = headings.filter((h) => h.endsWith("?")).length;
  return {
    words: body ? body.split(" ").length : 0,
    headings,
    // A real table has several rows; layout tables with one or two don't count.
    hasTable: [...content.matchAll(/<table\b[\s\S]*?<\/table>/gi)].some((t) => (t[0].match(/<tr\b/gi) ?? []).length >= 3),
    hasFaq:
      faqSchema ||
      questions >= 3 ||
      headings.some((h) => /\b(faqs?|frequently asked)\b/i.test(h)) ||
      /\bid\s*=\s*["']faqs?["']/i.test(content) ||
      // Accordions: several <details> whose summary is a question.
      [...content.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi)].filter((m) => text(m[1] ?? "", 200).endsWith("?")).length >= 3 ||
      [...content.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>/gi)].filter((m) => text(m[1] ?? "", 200).endsWith("?")).length >= 3,
    text: body,
  };
}

// ── Fetching ───────────────────────────────────────────────────────────────

/**
 * Guarded GET of one HTML page. Returns the HTML and the final URL, or null
 * with the last status when it can't be fetched. host null allows any
 * public site.
 */
export async function fetchHtml(
  url: string,
  host: string | null,
  fetchImpl: typeof fetch = fetch,
  resolve: HostResolver = defaultResolver,
  kind: "html" | "xml" = "html",
): Promise<{ html: string | null; status: number; finalUrl: string }> {
  const none = (status: number) => ({ html: null, status, finalUrl: url });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let current = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertFetchable(current, host, resolve);
      const res = await fetchImpl(current.toString(), {
        headers: { "user-agent": USER_AGENT, accept: kind === "xml" ? "application/xml,text/xml" : "text/html,application/xhtml+xml" },
        redirect: "manual",
        signal: ctrl.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return none(res.status);
        current = new URL(loc, current);
        continue;
      }
      if (!res.ok) return none(res.status);
      const type = res.headers.get("content-type") ?? "";
      if (!(kind === "xml" ? /xml|text\/plain/i : /text\/html|application\/xhtml/i).test(type)) return none(res.status);
      return { html: await readCapped(res), status: res.status, finalUrl: current.toString() };
    }
    return none(0);
  } catch {
    return none(0);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPage(url: string, host: string, targets: Set<string>, fetchImpl: typeof fetch, resolve: HostResolver): Promise<PageFacts> {
  const r = await fetchHtml(url, host, fetchImpl, resolve);
  if (r.html === null) return { url, ok: false, status: r.status, title: "", h1: [], opening: "", links: [] };
  return { url, ok: true, status: r.status, ...extractPageFacts(r.html, r.finalUrl, targets) };
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, MAX_BYTES);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

/** The site's most-clicked pages in the current window. */
export function hubPages(pages: KeyedRow[], limit = PAGE_CHECK_HUBS): string[] {
  return [...pages].filter((p) => p.clicks > 0).sort((a, b) => b.clicks - a.clicks).slice(0, limit).map((p) => p.key);
}

/**
 * Fetch the target pages and the site's most-clicked pages. Never throws:
 * a page that can't be fetched is stored with ok: false.
 */
export async function checkPages(args: {
  snapshot: GscSnapshot;
  /** Page URLs the insights are about. */
  targets: string[];
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  now?: Date;
}): Promise<PageChecks | null> {
  const host = propertyHost(args.snapshot.siteUrl);
  if (!host) return null;
  const targets = [...new Set(args.targets)].slice(0, PAGE_CHECK_MAX_TARGETS);
  if (targets.length === 0) return null;
  const hubs = hubPages(args.snapshot.pages.current);
  const targetSet = new Set(targets.map(normalizePageUrl));
  const urls = [...new Map([...targets, ...hubs].map((u) => [normalizePageUrl(u), u])).values()];

  const pages: PageChecks["pages"] = {};
  const fetchImpl = args.fetchImpl ?? fetch;
  const resolve = args.resolve ?? defaultResolver;
  for (let i = 0; i < urls.length; i += 5) {
    const batch = urls.slice(i, i + 5);
    const facts = await Promise.all(batch.map((u) => fetchPage(u, host, targetSet, fetchImpl, resolve)));
    batch.forEach((u, j) => {
      pages[normalizePageUrl(u)] = facts[j]!;
    });
  }
  return {
    checkedAt: (args.now ?? new Date()).toISOString(),
    pages,
    hubs: hubs.map(normalizePageUrl).filter((h) => pages[h]?.ok),
  };
}
