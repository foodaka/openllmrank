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
// title, H1, tables or FAQ in the browser reads as "missing" here, so the
// insight copy says "we couldn't find", never "isn't there".

import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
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

export const PAGE_CHECK_MAX_TARGETS = 14;
export const PAGE_CHECK_HUBS = 5;
const TIMEOUT_MS = 8_000;
const DNS_TIMEOUT_MS = 4_000;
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
async function assertFetchable(url: URL, host: string | null, resolve: HostResolver): Promise<string[]> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("not http(s)");
  if (url.username || url.password) throw new Error("credentials in URL");
  if (url.port && url.port !== "443" && url.port !== "80") throw new Error("non-standard port");
  if (host !== null && !onProperty(url, host)) throw new Error("outside the connected property");
  // The lookup can't be cancelled, so it gets its own limit.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const addrs = await Promise.race([
    resolve(url.hostname),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("lookup timed out")), DNS_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  if (addrs.length === 0 || addrs.some(isPrivateAddress)) throw new Error("not a public address");
  return addrs;
}

// ── HTML facts ─────────────────────────────────────────────────────────────
//
// Pages are untrusted and can be large, so nothing here runs a regular
// expression over the whole document that could back off and rescan: the
// page is cut into tags and text in one pass (indexOf only), and every fact
// is read from that list. A page of unclosed tags costs the same as a
// well-formed one.

// Latin-1 named entities, in code-point order from U+00A0.
const LATIN1 = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const NAMED = new Map<string, string>([
  ...LATIN1.map((n, i): [string, string] => [n, String.fromCodePoint(0xa0 + i)]),
  ["OElig", "Œ"], ["oelig", "œ"], ["Scaron", "Š"], ["scaron", "š"], ["Yuml", "Ÿ"], ["euro", "€"], ["trade", "™"], ["bull", "•"],
]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };

/** Soft hyphens and zero-width characters: invisible, but they split a word in two for matching. */
export const INVISIBLE = new RegExp(`[${String.fromCharCode(0xad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff)}]`, "g");

function decode(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d) => safeChar(Number(d)))
    .replace(/&([a-z][a-z0-9]{1,7});/gi, (m, n) => NAMED.get(n) ?? ENTITIES[n.toLowerCase()] ?? NAMED.get(n.toLowerCase()) ?? m);
}
function safeChar(code: number): string {
  return code > 31 && code < 0x10ffff && !(code >= 0x7f && code <= 0x9f) ? String.fromCodePoint(code) : " ";
}
/** Decoded, single-spaced text with control characters removed, capped. */
function clean(raw: string, max: number): string {
  const t = decode(raw).replace(INVISIBLE, "").replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max);
}

/** 0 text, 1 opening tag, 2 closing tag. */
type Tok = { k: 0; v: string } | { k: 1 | 2; name: string; attrs: string };

const MAX_TOKENS = 250_000;
/** Elements whose content is never page text. */
const DROP = new Set(["script", "style", "noscript", "template", "svg"]);
/** Site chrome, left out of the page's content (links inside it still count as links). */
const CHROME = new Set(["nav", "footer", "aside", "form"]);

/**
 * Index of the ">" that ends the tag starting at `from`, skipping any ">"
 * inside a quoted attribute value (class="[&>svg]:size-4"). -1 when the tag
 * never ends. A quote only opens a value right after "=", and a value whose
 * closing quote is missing or far away is treated as unquoted, so one stray
 * quote can't swallow the page. `seen` remembers that a quote character has
 * no further occurrence, which keeps the whole scan linear.
 */
function tagEnd(html: string, from: number, seen: { dq: boolean; sq: boolean }): number {
  const n = html.length;
  let afterEq = false;
  for (let i = from; i < n; i++) {
    const c = html.charCodeAt(i);
    if (c === 62) return i;
    if ((c === 34 || c === 39) && afterEq) {
      const gone = c === 34 ? seen.dq : seen.sq;
      if (!gone) {
        const close = html.indexOf(c === 34 ? '"' : "'", i + 1);
        if (close === -1) {
          if (c === 34) seen.dq = true;
          else seen.sq = true;
        } else if (close - i <= 4000) {
          i = close;
        }
      }
      afterEq = false;
    } else if (c === 61) {
      afterEq = true;
    } else if (c !== 32 && c !== 9 && c !== 10 && c !== 13) {
      afterEq = false;
    }
  }
  return -1;
}

function tokenize(html: string): Tok[] {
  const out: Tok[] = [];
  const n = html.length;
  const closers = new Map<string, RegExp | null>();
  const seen = { dq: false, sq: false };
  let i = 0;
  let gt = -1;
  while (i < n && out.length < MAX_TOKENS) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out.push({ k: 0, v: html.slice(i) });
      break;
    }
    if (lt > i) out.push({ k: 0, v: html.slice(i, lt) });
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    const head = html.slice(lt + 1, lt + 34);
    const m = /^(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(head);
    if (!m) {
      if (head[0] === "!" || head[0] === "?") {
        if (gt <= lt) {
          gt = html.indexOf(">", lt + 1);
          if (gt === -1) break;
        }
        i = gt + 1;
      } else {
        out.push({ k: 0, v: "<" });
        i = lt + 1;
      }
      continue;
    }
    gt = tagEnd(html, lt + 1 + m[0].length, seen);
    if (gt === -1) break;
    const name = m[2]!.toLowerCase();
    const closing = m[1] === "/";
    const attrs = closing ? "" : html.slice(lt + 1 + m[0].length, gt);
    if (!closing && (DROP.has(name) || name === "title") && !attrs.trimEnd().endsWith("/")) {
      // Skip to the element's end. An element that is never closed is
      // treated as an ordinary tag, and its end is not searched for again.
      let re = closers.get(name);
      if (re === undefined) {
        re = new RegExp(`</${name}\\b`, "gi");
        closers.set(name, re);
      }
      if (re) {
        re.lastIndex = gt + 1;
        const c = re.exec(html);
        if (!c) {
          closers.set(name, null);
        } else {
          if (name === "title") out.push({ k: 1, name, attrs: "" }, { k: 0, v: html.slice(gt + 1, c.index) }, { k: 2, name, attrs: "" });
          const end = html.indexOf(">", c.index);
          if (end === -1) break;
          gt = end;
          i = end + 1;
          continue;
        }
      }
    }
    out.push({ k: closing ? 2 : 1, name, attrs });
    i = gt + 1;
  }
  return out;
}

/** For each opening chrome tag with a matching close, the index of that close; -1 otherwise. */
function chromeSpans(toks: Tok[]): Int32Array {
  const end = new Int32Array(toks.length).fill(-1);
  const open: Record<string, number[]> = {};
  let lastH1 = -1;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.k === 1 && t.name === "h1") lastH1 = i;
    if (t.k === 0 || !CHROME.has(t.name)) continue;
    if (t.k === 1) (open[t.name] ??= []).push(i);
    else {
      const start = open[t.name]?.pop();
      // A "chrome" element around most of the page (a form wrapping the
      // whole document), or one that holds the page's H1 (a signup hero),
      // is the page, not chrome.
      if (start !== undefined && i - start <= toks.length * 0.5 && lastH1 < start) end[start] = i;
    }
  }
  return end;
}

function attr(attrs: string, name: "href" | "id" | "class"): string | null {
  if (attrs.length > 4000) return null;
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

class Collector {
  parts: string[] = [];
  size = 0;
  constructor(private max: number) {}
  add(v: string) {
    if (this.size >= this.max) return;
    this.parts.push(v);
    this.size += v.length + 1;
  }
}

const TEXT_MAX = 300_000;
const MAX_LINKS_READ = 20_000;
const FAQ_HEADING = /\b(faqs?|frequently asked)\b|^(common |popular |your |top )?questions( (and|&) answers)?[.:]?$/i;
/** Elements whose start ends an open heading, term or button that was never closed. */
/**
 * Only elements that can't sit inside a heading or a question: a <div> or
 * <p> inside an <h1> (split-line hero headings) is part of the heading.
 */
const BLOCK = new Set(["h1", "h2", "h3", "h4", "dt", "dd", "dl", "details", "summary", "button", "table"]);
const FAQ_CONTAINER = new Set(["section", "div", "dl", "ul", "ol", "article", "details", "main", "h2", "h3"]);

type Read = Omit<PageFacts, "url" | "ok" | "status"> & PageContent;

function readPage(html: string, pageUrl: string | null, targets: Set<string> | null): Read {
  const toks = tokenize(html);
  const chromeEnd = chromeSpans(toks);

  // Title and links come from the whole page: a navigation link is still a link.
  let title = "";
  const links: PageFacts["links"] = [];
  {
    const self = pageUrl ? normalizePageUrl(pageUrl) : "";
    const seen = new Set<string>();
    let anchor: { to: string; text: Collector } | null = null;
    let hrefs = 0;
    const closeAnchor = () => {
      if (!anchor) return;
      const text = clean(anchor.text.parts.join(" "), 80);
      // Keep each distinct anchor (a page often links the same target from
      // its navigation and its body), a few per target.
      const key = `${anchor.to} ${text.toLowerCase()}`;
      if (!seen.has(key) && links.filter((l) => l.to === anchor!.to).length < 4) {
        seen.add(key);
        links.push({ to: anchor.to, text });
      }
      anchor = null;
    };
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]!;
      if (t.k === 0) {
        anchor?.text.add(t.v);
      } else if (t.name === "title" && t.k === 1 && !title) {
        const next = toks[i + 1];
        if (next && next.k === 0) title = clean(next.v.slice(0, 2000), 300);
      } else if (t.name === "a" && pageUrl && targets) {
        closeAnchor();
        if (t.k === 1 && hrefs < MAX_LINKS_READ) {
          const href = attr(t.attrs, "href");
          if (href === null) continue;
          hrefs++;
          try {
            const to = normalizePageUrl(new URL(decode(href), pageUrl).toString());
            if (to !== self && targets.has(to)) anchor = { to, text: new Collector(400) };
          } catch {
            // not a URL
          }
        }
      }
    }
    closeAnchor();
  }

  // Content: everything outside navigation, footers, sidebars and forms.
  const body = new Collector(TEXT_MAX);
  const h1: string[] = [];
  const headings: string[] = [];
  let capture: { name: string; text: Collector } | null = null;
  let beforeH1 = -1;
  let afterH1 = -1;
  let tableDepth = 0;
  let rows = 0;
  let hasTable = false;
  let questions = 0;
  let faqMarker = false;
  const endCapture = () => {
    if (!capture) return;
    const text = clean(capture.text.parts.join(" "), capture.name === "h1" ? 300 : 120);
    if (capture.name === "h1") {
      if (text && h1.length < 3) h1.push(text);
      if (afterH1 === -1) afterH1 = body.parts.length;
    } else if (capture.name === "h2" || capture.name === "h3") {
      if (text && headings.length < 80) headings.push(text);
    } else if (text.endsWith("?")) {
      questions++;
    }
    capture = null;
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.k === 0) {
      body.add(t.v);
      capture?.text.add(t.v);
      continue;
    }
    if (t.name === "title") {
      // The title's text is not page content.
      if (t.k === 1 && toks[i + 1]?.k === 0) i++;
      continue;
    }
    if (t.k === 1 && chromeEnd[i]! !== -1) {
      i = chromeEnd[i]!;
      continue;
    }
    if (t.k === 1) {
      if (!faqMarker && t.attrs.length > 0 && FAQ_CONTAINER.has(t.name)) {
        const id = attr(t.attrs, "id");
        const cls = attr(t.attrs, "class");
        if ((id && /^faqs?$/i.test(id)) || (cls && /(^|[\s_-])faqs?([\s_-]|$)/i.test(cls))) faqMarker = true;
      }
      // An unclosed <dt>, or a heading wrapped in a button, ends here.
      if (capture && BLOCK.has(t.name) && t.name !== capture.name) endCapture();
      if (t.name === "table") {
        if (tableDepth === 0) rows = 0;
        tableDepth++;
      } else if (t.name === "tr" && tableDepth > 0) {
        rows++;
      } else if (!capture && (t.name === "h1" || t.name === "h2" || t.name === "h3" || t.name === "h4" || t.name === "summary" || t.name === "dt" || (t.name === "button" && /\baria-(expanded|controls)\b/i.test(t.attrs.slice(0, 2000))))) {
        // A button only counts as a question when it opens something (an accordion).
        capture = { name: t.name, text: new Collector(600) };
        if (t.name === "h1" && beforeH1 === -1) beforeH1 = body.parts.length;
      }
      continue;
    }
    if (t.name === "table" && tableDepth > 0) {
      tableDepth--;
      // A real table has several rows; layout tables with one or two don't count.
      if (tableDepth === 0 && rows >= 3) hasTable = true;
    } else if (capture && t.name === capture.name) {
      endCapture();
    }
  }
  if (capture) endCapture();
  if (tableDepth > 0 && rows >= 3) hasTable = true;

  const text = clean(body.parts.join(" "), TEXT_MAX);
  let opening: string;
  if (beforeH1 !== -1) {
    const before = clean(body.parts.slice(Math.max(0, beforeH1 - 60), beforeH1).join(" "), 100_000).slice(-150);
    const after = afterH1 === -1 ? "" : clean(body.parts.slice(afterH1, afterH1 + 200).join(" ").slice(0, 20_000), 500);
    opening = `${before} ${after}`.trim();
  } else {
    opening = text.slice(0, 500);
  }
  const hasFaq =
    /"@type"\s{0,8}:\s{0,8}\[?\s{0,8}"FAQPage"/i.test(html) ||
    faqMarker ||
    headings.filter((h) => h.endsWith("?")).length >= 3 ||
    headings.some((h) => FAQ_HEADING.test(h)) ||
    // Accordions: several summaries, definition terms or buttons that are questions.
    questions >= 3;
  return { title, h1, opening, links, words: text ? text.split(" ").length : 0, hasTable, hasFaq, headings, text };
}

/** Pull the facts the insights need out of a page's HTML. Exported for tests. */
export function extractPageFacts(html: string, pageUrl: string, targets: Set<string>): Omit<PageFacts, "url" | "ok" | "status"> {
  const r = readPage(html, pageUrl, targets);
  return { title: r.title, h1: r.h1, opening: r.opening, links: r.links, words: r.words, hasTable: r.hasTable, hasFaq: r.hasFaq };
}

/** Headings, length and structure of a page's main content. Exported for tests. */
export function extractPageContent(html: string): PageContent {
  const r = readPage(html, null, null);
  return { words: r.words, headings: r.headings, hasTable: r.hasTable, hasFaq: r.hasFaq, text: r.text };
}

/** The page's title, read the same way as everything else. */
export function extractTitle(html: string): string {
  return readPage(html.slice(0, 200_000), null, null).title;
}

// ── Fetching ───────────────────────────────────────────────────────────────

type Raw = { status: number; location: string | null; type: string; body: string | null };

/**
 * Text of a fetched body, in the charset the response or the page declares
 * (UTF-8 otherwise). Throws when the charset is one this runtime can't
 * decode: the page is then "not read", never read as garbage.
 */
export function decodeBody(bytes: Buffer, contentType: string): string {
  const declared = /charset\s*=\s*["']?([a-z0-9_-]{2,30})/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}charset\s*=\s*["']?([a-z0-9_-]{2,30})/i.exec(bytes.subarray(0, 2048).toString("latin1"))?.[1];
  if (!declared || /^utf-?8$/i.test(declared)) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    if (/^(iso-?8859-?1|latin-?1|windows-?1252|cp-?1252|us-ascii|ascii)$/i.test(declared)) return bytes.toString("latin1");
    throw new Error(`unsupported charset ${declared}`);
  }
}

/**
 * GET over a connection that can only go to `address`: the address that was
 * just checked. Without this the name would be resolved a second time when
 * connecting, and a site owner could answer the check with a public address
 * and the connection with an internal one.
 *
 * A body is returned only when it arrived whole (or reached the size cap).
 * A timeout, a cut connection or a broken encoding rejects, so half a page
 * is never read as the page. Exported for tests.
 */
export function pinnedGet(url: URL, address: string, headers: Record<string, string>, signal: AbortSignal, wantBody: (status: number, type: string) => boolean): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const family = isIP(address);
    const lookup = (_host: string, opts: unknown, cb: (...a: unknown[]) => void) => {
      const all = typeof opts === "object" && opts !== null && (opts as { all?: boolean }).all;
      if (all) cb(null, [{ address, family }]);
      else cb(null, address, family);
    };
    let settled = false;
    const fail = (e: unknown) => {
      if (settled) return;
      settled = true;
      req.destroy();
      signal.removeEventListener("abort", onAbort);
      reject(e instanceof Error ? e : new Error("fetch failed"));
    };
    const onAbort = () => fail(new Error("timed out"));
    if (signal.aborted) return reject(new Error("timed out"));
    signal.addEventListener("abort", onAbort, { once: true });
    const req = (url.protocol === "https:" ? https : http).request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: { ...headers, "accept-encoding": "gzip, br" },
        lookup: lookup as never,
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
        const type = one(res.headers["content-type"]) ?? "";
        const base = { status, location: one(res.headers.location), type };
        const done = (body: string | null) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          resolve({ ...base, body });
          req.destroy();
        };
        if (!wantBody(status, type)) {
          res.resume();
          done(null);
          return;
        }
        const enc = (one(res.headers["content-encoding"]) ?? "").toLowerCase();
        const stream: Readable = enc.includes("br") ? res.pipe(createBrotliDecompress()) : enc.includes("gzip") ? res.pipe(createGunzip()) : enc.includes("deflate") ? res.pipe(createInflate()) : res;
        const chunks: Buffer[] = [];
        const finish = (bytes: Buffer) => {
          try {
            done(decodeBody(bytes, type));
          } catch (e) {
            fail(e);
          }
        };
        let size = 0;
        let rawSize = 0;
        const expected = Number(one(res.headers["content-length"]));
        res.on("data", (c: Buffer) => {
          rawSize += c.length;
        });
        stream.on("data", (c: Buffer) => {
          chunks.push(c);
          size += c.length;
          // The cap is the one case where a partial body is the intended result.
          if (size >= MAX_BYTES) finish(Buffer.concat(chunks).subarray(0, MAX_BYTES));
        });
        stream.on("end", () => {
          // "end" also fires in some runtimes when the request is torn down.
          if (signal.aborted || (Number.isFinite(expected) && expected > 0 && rawSize < expected)) return fail(new Error("incomplete response"));
          finish(Buffer.concat(chunks));
        });
        stream.on("error", fail);
        res.on("error", fail);
        res.on("aborted", () => fail(new Error("connection closed early")));
        res.on("close", () => {
          if (!res.complete) fail(new Error("connection closed early"));
        });
      },
    );
    req.on("error", fail);
    req.end();
  });
}

/**
 * Guarded GET of one HTML page. Returns the HTML and the final URL, or null
 * with the last status when it can't be fetched. host null allows any
 * public site. With no fetchImpl (production) each request is pinned to the
 * address that passed the check; a fetchImpl is for tests.
 */
export async function fetchHtml(
  url: string,
  host: string | null,
  fetchImpl?: typeof fetch,
  resolve: HostResolver = defaultResolver,
  kind: "html" | "xml" = "html",
): Promise<{ html: string | null; status: number; finalUrl: string }> {
  const none = (status: number) => ({ html: null, status, finalUrl: url });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const headers = { "user-agent": USER_AGENT, accept: kind === "xml" ? "application/xml,text/xml" : "text/html,application/xhtml+xml" };
  const typeOk = (type: string) => (kind === "xml" ? /xml|text\/plain/i : /text\/html|application\/xhtml/i).test(type);
  try {
    let current = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const addresses = await assertFetchable(current, host, resolve);
      let raw: Raw;
      if (fetchImpl) {
        const res = await fetchImpl(current.toString(), { headers, redirect: "manual", signal: ctrl.signal });
        const type = res.headers.get("content-type") ?? "";
        raw = { status: res.status, location: res.headers.get("location"), type, body: res.ok && typeOk(type) ? await readCapped(res) : null };
      } else {
        // Prefer IPv4: not every host we run on has an IPv6 route.
        const address = addresses.find((a) => isIP(a) === 4) ?? addresses[0]!;
        raw = await pinnedGet(current, address, headers, ctrl.signal, (status, type) => status >= 200 && status < 300 && typeOk(type));
      }
      if (raw.status >= 300 && raw.status < 400) {
        if (!raw.location) return none(raw.status);
        current = new URL(raw.location, current);
        continue;
      }
      // An empty 200 is not a page we can say anything about.
      if (raw.body === null || raw.body.trim() === "") return none(raw.status);
      return { html: raw.body, status: raw.status, finalUrl: current.toString() };
    }
    return none(0);
  } catch {
    return none(0);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPage(url: string, host: string, targets: Set<string>, fetchImpl: typeof fetch | undefined, resolve: HostResolver): Promise<PageFacts> {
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
  const fetchImpl = args.fetchImpl;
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
