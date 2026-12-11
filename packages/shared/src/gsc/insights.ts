// Insights from a Search Console snapshot, joined with what openllmrank
// already knows about AI answers. Pure functions: every number the UI or
// the chat quotes is computed here, never by a model.
//
// Insight kinds:
//   striking          a query whose best page sits at position 5-20 with real demand
//   dropped           a query that ranked clearly higher in the previous window
//   ai_gap            Google ranks you for a tracked question, AI answers cite a rival
//   ai_absorbed       a page Google mostly shows inside AI Overviews / AI Mode, rarely clicked
//   declining         a page that lost clicks while its position held
//   untracked         question-shaped searches you get impressions for but don't track

import { createHash } from "node:crypto";
import type { RankComparison } from "./compare";
import { normalizePageUrl, type PageChecks } from "./page-check";
import type { AiRow, GscSnapshot, KeyedRow, QueryPageRow } from "./snapshot";

export type InsightKind = "striking" | "dropped" | "ai_gap" | "ai_absorbed" | "declining" | "untracked";

export type GscInsight = {
  /** Stable across syncs, so action states (open/shipped/dismissed) stick. */
  key: string;
  kind: InsightKind;
  title: string;
  why: string;
  evidence: string[];
  todo: string[];
  estimate: { value: string; label: string };
  /**
   * Sort weight, bigger first, on a rough "clicks a month" scale so kinds
   * compare: striking/declining use clicks; the AI kinds convert.
   */
  weight: number;
  urls: string[];
  /** For kind "untracked": the searches to offer as tracked questions. */
  queries?: string[];
};

export type TrackedQuestion = {
  text: string;
  /** Share of AI answers citing the brand, 0..1; null before the first run. */
  brandRate: number | null;
  leader: { name: string; rate: number } | null;
};

export const STRIKING_MIN_POSITION = 5;
export const STRIKING_MAX_POSITION = 20;
export const STRIKING_MIN_IMPRESSIONS = 50;
const MAX_PER_KIND = 5;
/** Minimum leader-minus-brand gap, in points, for an ai_gap insight. */
export const AI_GAP_MIN_POINTS = 15;
/** A query counts as dropped when it lost at least this many positions between windows. */
export const DROPPED_MIN_POSITIONS = 3;
/** Only queries that ranked at least this well before count as dropped. */
export const DROPPED_MAX_PREV_POSITION = 20;

/**
 * Typical organic click-through rate by position. A rough industry curve,
 * used only to size opportunities ("about N more clicks"), never shown as data.
 */
export function typicalCtr(position: number): number {
  const curve = [0.27, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018];
  if (position < 1) return curve[0]!;
  if (position <= 10) return curve[Math.round(position) - 1] ?? 0.018;
  return Math.max(0.004, 0.012 - (position - 11) * 0.0008);
}

// ── Text helpers ───────────────────────────────────────────────────────────

const STOP = new Set([
  "a", "an", "the", "for", "to", "of", "in", "on", "and", "or", "is", "are", "with", "my", "your", "our",
  "what", "which", "how", "do", "does", "can", "best", "top", "vs", "i", "we", "you", "it", "be", "should",
  "that", "this", "from", "by", "at", "as", "about", "2024", "2025", "2026", "2027",
]);

export function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/[\s-]+/)
      .filter((t) => t.length > 1 && !STOP.has(t))
      .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t)),
  );
}

/** Overlap of two phrases' meaningful words, 0..1 (Jaccard). */
export function similarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

export function isBrandedQuery(query: string, brandName: string): boolean {
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  const b = brandName.toLowerCase().replace(/[^a-z0-9]/g, "");
  return b.length >= 3 && q.includes(b);
}

const QUESTION_START = /^(how|what|which|why|when|where|who|is|are|does|do|can|should|will|best|top)\b/i;

export function isQuestionShaped(query: string): boolean {
  return QUESTION_START.test(query.trim()) || query.trim().split(/\s+/).length >= 5 || /\b(vs|versus|alternative|alternatives)\b/i.test(query);
}

/** Path for display: https://x.com/blog/a → /blog/a */
export function displayPath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

/** How to name a page in a sentence: its path, or "your homepage". */
function pageName(url: string): string {
  const path = cleanQuery(displayPath(url), 100);
  return path === "/" ? "your homepage" : path;
}
function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}
function pct(n: number, digits = 0): string {
  return `${(n * 100).toFixed(digits)}%`;
}
function pos(n: number | null): string {
  return n === null ? "n/a" : n.toFixed(1);
}
/**
 * Stable action key. Hashed, so the key stored in brand_action_states (which
 * every account member can read) carries no search text, and non-Latin
 * queries don't all collapse to the same key.
 */
function keyFor(kind: string, text: string): string {
  return `gsc:${kind}:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
}

/**
 * Search queries are typed by the public, so they are untrusted text that
 * ends up in titles, prompts for coding agents and the chat. One line,
 * no control characters, capped.
 */
export function cleanQuery(text: string, max = 80): string {
  const one = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
}

// ── Building blocks ────────────────────────────────────────────────────────

/** Each query's best-ranking page (lowest position, then most impressions). */
export function bestPagePerQuery(rows: QueryPageRow[]): QueryPageRow[] {
  const best = new Map<string, QueryPageRow>();
  for (const r of rows) {
    if (r.position === null) continue;
    const cur = best.get(r.query);
    if (!cur || r.position < cur.position! || (r.position === cur.position && r.impressions > cur.impressions)) {
      best.set(r.query, r);
    }
  }
  return [...best.values()];
}

/** Query rows plus their best page, positions 5-20, real demand, sorted by impressions. */
export function strikingDistance(snapshot: GscSnapshot, brandName: string): QueryPageRow[] {
  return bestPagePerQuery(snapshot.queryPages)
    .filter(
      (r) =>
        r.position !== null &&
        r.position >= STRIKING_MIN_POSITION &&
        r.position <= STRIKING_MAX_POSITION &&
        r.impressions >= STRIKING_MIN_IMPRESSIONS &&
        !isBrandedQuery(r.query, brandName),
    )
    .sort((a, b) => b.impressions - a.impressions);
}

export type DroppedRow = {
  query: string;
  /** Best-ranking page for the query now, when Search Console reports one. */
  page: string | null;
  cur: KeyedRow;
  prev: KeyedRow;
  /** Positions lost; positive. */
  lost: number;
};

/**
 * Queries that ranked clearly better in the previous window. Both windows
 * need enough impressions for the average position to mean something.
 */
export function droppedQueries(snapshot: GscSnapshot, brandName: string): DroppedRow[] {
  const prevBy = new Map(snapshot.queries.previous.map((r) => [r.key, r]));
  const pageBy = new Map(bestPagePerQuery(snapshot.queryPages).map((r) => [r.query, r.page]));
  const out: DroppedRow[] = [];
  for (const cur of snapshot.queries.current) {
    const prev = prevBy.get(cur.key);
    if (!prev || prev.position === null || cur.position === null) continue;
    if (prev.position > DROPPED_MAX_PREV_POSITION) continue;
    const lost = cur.position - prev.position;
    if (lost < DROPPED_MIN_POSITIONS) continue;
    if (Math.max(cur.impressions, prev.impressions) < STRIKING_MIN_IMPRESSIONS || Math.min(cur.impressions, prev.impressions) < 10) continue;
    if (isBrandedQuery(cur.key, brandName)) continue;
    out.push({ query: cur.key, page: pageBy.get(cur.key) ?? null, cur, prev, lost });
  }
  return out.sort((a, b) => droppedWeight(b) - droppedWeight(a));
}

/** Clicks a month the query would get back at its previous position. */
function droppedWeight(r: DroppedRow): number {
  const ctr = r.cur.impressions > 0 ? r.cur.clicks / r.cur.impressions : 0;
  return Math.max(0, Math.max(r.cur.impressions, r.prev.impressions) * (typicalCtr(r.prev.position!) - ctr));
}

/**
 * Pages worth fetching during a sync: the ones the striking and dropped
 * insights are about. Brand-agnostic, so it may include a few pages the
 * insights later skip as branded.
 */
export function pageCheckTargets(snapshot: GscSnapshot): string[] {
  const pages = [
    ...droppedQueries(snapshot, "").slice(0, MAX_PER_KIND).map((r) => r.page),
    ...strikingDistance(snapshot, "").slice(0, MAX_PER_KIND).map((r) => r.page),
    ...decliningPages(snapshot).map((d) => d.cur.key),
    // The AI-gap insight is about page-one rankings; which ones depends on
    // the tracked questions, so take the biggest.
    ...bestPagePerQuery(snapshot.queryPages)
      .filter((r) => r.position !== null && r.position <= 10)
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, MAX_PER_KIND)
      .map((r) => r.page),
  ].filter((p): p is string => Boolean(p));
  return [...new Set(pages)];
}

/** Pages that lost at least 30% of their clicks while their position held. */
export function decliningPages(snapshot: GscSnapshot): { cur: KeyedRow; prev: KeyedRow }[] {
  const prevPages = new Map(snapshot.pages.previous.map((p) => [p.key, p]));
  return snapshot.pages.current
    .map((p) => ({ cur: p, prev: prevPages.get(p.key) }))
    .filter((x): x is { cur: KeyedRow; prev: KeyedRow } =>
      Boolean(
        x.prev &&
        x.prev.clicks >= 20 &&
        x.cur.clicks <= x.prev.clicks * 0.7 &&
        x.cur.position !== null &&
        x.prev.position !== null &&
        x.cur.position - x.prev.position <= 1.5,
      ),
    )
    .sort((a, b) => (b.prev.clicks - b.cur.clicks) - (a.prev.clicks - a.cur.clicks))
    .slice(0, MAX_PER_KIND);
}

/** The searches worth a ranking comparison: dropped first, then the biggest in striking distance. */
export function comparisonTargets(snapshot: GscSnapshot): { query: string; page: string }[] {
  const out: { query: string; page: string }[] = [];
  const seen = new Set<string>();
  const add = (query: string, page: string | null) => {
    if (!page || seen.has(query)) return;
    seen.add(query);
    out.push({ query, page });
  };
  for (const r of droppedQueries(snapshot, "")) add(r.query, r.page);
  for (const r of strikingDistance(snapshot, "")) add(r.query, r.page);
  return out.slice(0, 2);
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length === 0 ? 0 : s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
function roundTo(n: number, step: number): number {
  return Math.max(step, Math.round(n / step) * step);
}

export type RankingAdvice = { todo: string[]; evidence: string[] };

/**
 * What ranks above the customer's page and, where those pages could be
 * read, what they have that it doesn't. Null when no comparison is stored
 * or there is nothing specific to say.
 */
export function rankingAdvice(args: { page: string; comparison: RankComparison | null | undefined }): RankingAdvice | null {
  const c = args.comparison;
  if (!c || c.above.length === 0) return null;
  const page = pageName(args.page);
  const Page = cap(page);
  const n = c.above.length;
  const read = c.above.filter((p) => p.ok);
  const todo: string[] = [];
  const named = (pages: RankComparison["above"], max = 3) => list(pages.slice(0, max).map((p) => p.domain));

  const stores = c.above.filter((p) => p.kind === "store");
  if (stores.length > 0 && (stores[0]!.position <= 3 || stores.length >= 2)) {
    todo.push(
      `App-store listings rank for this search (${named(stores, 2)}, from position ${stores[0]!.position}). Google treats it as a search for an app, so the name and description of your own store listing count here as much as ${page} does.`,
    );
  }
  const roundups = c.above.filter((p) => p.kind === "roundup");
  if (roundups.length >= 2) {
    const examples = roundups.slice(0, 3).map((p) => `“${cleanQuery(p.title, 60)}” (${p.domain})`);
    // Where a roundup could be read, say whether it already lists the customer.
    const listed = roundups.filter((p) => p.mentionsYou === true);
    const notListed = roundups.filter((p) => p.mentionsYou === false);
    const ask =
      notListed.length > 0
        ? `${listed.length > 0 ? `You're already in ${named(listed)}. ` : ""}We read ${named(notListed, 4)} and ${notListed.length === 1 ? "it doesn't" : "they don't"} mention you: ask ${notListed.length === 1 ? "it" : "them"} to add you first.`
        : listed.length > 0
          ? `You're already in ${named(listed)}; ask the others to add you, or publish your own comparison.`
          : `Ask each to add you, or publish your own comparison.`;
    todo.push(`${roundups.length} of the ${n} results above you are roundups: ${list(examples)}. One product's page rarely outranks these, and AI answers cite them too. ${ask}`);
  }
  const community = c.above.filter((p) => p.kind === "community");
  if (community.length > 0) {
    todo.push(`${community.length === 1 ? "A community thread ranks" : `${community.length} community threads rank`} above you (${named(community)}). Answer in ${community.length === 1 ? "it" : "them"} where it's useful: these get read and cited.`);
  }
  if (c.own.ok && read.length >= 1) {
    // "3 of the 4 pages above you have", or the one page by name.
    const who = (k: number, has: string) =>
      read.length === 1 ? `${read[0]!.domain}, which ranks above you, has ${has}` : `${k} of the ${read.length} pages we read above you ${k === 1 ? "has" : "have"} ${has}`;
    if (read.length >= 2 && c.missingTopics.length > 0) {
      const topics = c.missingTopics.slice(0, 4).map((t) => `“${t.heading}” (${t.pages} of ${read.length})`);
      todo.push(`Pages above you have sections ${page} doesn't: ${list(topics)}. Decide which belong on your page and add them.`);
    }
    const typical = median(read.map((p) => p.words));
    if (typical >= 300 && c.own.words < typical * 0.6) {
      todo.push(`${Page} has about ${fmt(roundTo(c.own.words, 50))} words; ${read.length === 1 ? `${read[0]!.domain}, which ranks above you, has` : "the pages we read above it have"} about ${fmt(roundTo(typical, 50))}. Add depth where they go further.`);
    }
    const tables = read.filter((p) => p.hasTable).length;
    if (!c.own.hasTable && tables * 2 >= read.length) {
      todo.push(`${who(tables, "a comparison table")} and ${page} doesn't. Add one.`);
    }
    const faqs = read.filter((p) => p.hasFaq).length;
    if (!c.own.hasFaq && faqs * 2 >= read.length) {
      todo.push(`${who(faqs, "an FAQ")} and ${page} doesn't. Add one.`);
    }
    if (todo.length === 0 && read.length >= 3) {
      todo.push(`We compared ${page} with ${read.length} pages above it (${named(read)}) and found no gap in sections, length, tables or FAQs. The difference is more likely who links to them.`);
    }
  }
  if (todo.length === 0) return null;
  return { todo, evidence: [`above you${c.country ? ` (${c.country.toUpperCase()} results)` : ""}: ${named(c.above)}`] };
}

// ── On-page advice, checked against the live page ──────────────────────────

function covers(text: string, query: string): boolean {
  const have = tokens(text);
  const want = tokens(query);
  if (want.size === 0) return false;
  for (const t of want) if (!have.has(t)) return false;
  return true;
}

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export type OnPageAdvice = {
  /** Title / H1 / opening-text step. */
  targeting: string;
  /** Internal-links step; null when there is nothing useful to say. */
  links: string | null;
  /** True when the page was fetched and nothing on it needs changing. */
  alreadyDone: boolean;
};

/**
 * What to say about a page's title, H1, opening text and internal links.
 * With a stored check it states what is there; without one it stays a
 * "make sure" reminder, because we haven't looked.
 */
export function onPageAdvice(args: { page: string; query: string; checks: PageChecks | null | undefined }): OnPageAdvice {
  const page = pageName(args.page);
  const Page = cap(page);
  const query = cleanQuery(args.query);
  const key = normalizePageUrl(args.page);
  const facts = args.checks?.pages[key];
  if (!args.checks || !facts || !facts.ok) {
    return {
      targeting: `Make sure ${page} answers “${query}” directly in its title, H1 and first paragraph.`,
      links: `Link to ${page} from your most-visited pages with anchor text close to the search.`,
      alreadyDone: false,
    };
  }
  const checked = shortDate(args.checks.checkedAt);
  const places: [string, boolean][] = [
    ["title", covers(facts.title, args.query)],
    ["H1", facts.h1.some((h) => covers(h, args.query))],
    ["opening text", covers(facts.opening, args.query)],
  ];
  const missing = places.filter(([, ok]) => !ok).map(([name]) => name);
  const present = places.filter(([, ok]) => ok).map(([name]) => name);
  const targeting =
    missing.length === 0
      ? `${Page} already has “${query}” in its title, H1 and opening text (checked ${checked}), so rewording those won't move it.`
      : present.length === 0
        ? `We couldn't find “${query}” in the title, H1 or opening text of ${page} (checked ${checked}). Add it to all three.`
        : `${Page} has “${query}” in its ${list(present)}, but we couldn't find it in the ${list(missing)} (checked ${checked}). Add it there.`;

  const hubs = args.checks.hubs.filter((h) => h !== key);
  let links: string | null = null;
  let linksDone = true;
  if (hubs.length > 0) {
    const linking = hubs.filter((h) => args.checks!.pages[h]?.links.some((l) => l.to === key));
    const notLinking = hubs.filter((h) => !linking.includes(h));
    const path = (h: string) => cleanQuery(h.slice(h.indexOf("/") === -1 ? h.length : h.indexOf("/")) || "/", 60);
    if (notLinking.length === 0) {
      // Show the anchor that is closest to the search across those pages.
      const anchor = linking
        .flatMap((h) => args.checks!.pages[h]?.links.filter((l) => l.to === key && l.text).map((l) => l.text) ?? [])
        .sort((x, y) => similarity(y, args.query) - similarity(x, args.query))[0];
      links = `Your ${hubs.length === 1 ? "most-clicked page already links" : `${hubs.length} most-clicked pages already link`} to it${anchor ? `, as “${cleanQuery(anchor, 60)}”` : ""}. More internal links won't be the fix.`;
    } else {
      linksDone = false;
      links = `Link to ${page} from ${list(notLinking.map(path))}: ${notLinking.length === 1 ? "it gets" : "they get"} clicks but ${notLinking.length === 1 ? "doesn't" : "don't"} link to it yet. Use anchor text close to the search.`;
    }
  }
  return { targeting, links, alreadyDone: missing.length === 0 && linksDone };
}

export type MovedRow = { key: string; kind: "query" | "page"; clicks: number; prevClicks: number; delta: number };

/**
 * Biggest click gains and losses between the two windows. A key missing
 * from the other window counts as 0 clicks only when that window's rows are
 * complete; otherwise it might just be past the row cap, so it is skipped.
 */
export function whatMoved(snapshot: GscSnapshot, limit = 5): { gained: MovedRow[]; lost: MovedRow[] } {
  const rows: MovedRow[] = [];
  const diff = (kind: "query" | "page", cur: KeyedRow[], prev: KeyedRow[], curComplete: boolean, prevComplete: boolean) => {
    const prevBy = new Map(prev.map((r) => [r.key, r]));
    const curBy = new Map(cur.map((r) => [r.key, r]));
    for (const r of cur) {
      const p = prevBy.get(r.key);
      if (!p && !prevComplete) continue;
      rows.push({ key: r.key, kind, clicks: r.clicks, prevClicks: p?.clicks ?? 0, delta: r.clicks - (p?.clicks ?? 0) });
    }
    // Keys that vanished: only trust a disappearance when the current list is complete.
    for (const p of prev) {
      if (!curBy.has(p.key) && curComplete) {
        rows.push({ key: p.key, kind, clicks: 0, prevClicks: p.clicks, delta: -p.clicks });
      }
    }
  };
  diff("query", snapshot.queries.current, snapshot.queries.previous, snapshot.queries.currentComplete, snapshot.queries.previousComplete);
  diff("page", snapshot.pages.current, snapshot.pages.previous, snapshot.pages.currentComplete, snapshot.pages.previousComplete);
  return {
    gained: rows.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, limit),
    lost: rows.filter((r) => r.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, limit),
  };
}

/** Best Search Console query for a tracked question, if any is close enough. */
export function matchQuery(question: string, queries: KeyedRow[], minScore = 0.4): { row: KeyedRow; score: number } | null {
  let best: { row: KeyedRow; score: number } | null = null;
  for (const row of queries) {
    const score = similarity(question, row.key);
    if (score >= minScore && (!best || score > best.score || (score === best.score && row.impressions > best.row.impressions))) {
      best = { row, score };
    }
  }
  return best;
}

export type AiPageRow = AiRow & { totalImpressions: number; share: number; prevImpressions: number | null };

/** AI Overviews / AI Mode impressions per page, joined to the page's overall numbers. */
export function aiPageRows(snapshot: GscSnapshot): AiPageRow[] {
  if (!snapshot.aiPages) return [];
  const total = new Map(snapshot.pages.current.map((p) => [p.key, p.impressions]));
  const prev = new Map(snapshot.aiPages.previous.map((p) => [p.key, p.impressions]));
  return snapshot.aiPages.current.map((r) => {
    const t = Math.max(total.get(r.key) ?? r.impressions, r.impressions);
    return { ...r, totalImpressions: t, share: t > 0 ? r.impressions / t : 0, prevImpressions: prev.get(r.key) ?? null };
  });
}

// ── Insights ───────────────────────────────────────────────────────────────

export function computeGscInsights(args: {
  snapshot: GscSnapshot;
  brandName: string;
  trackedQuestions: TrackedQuestion[];
}): GscInsight[] {
  const { snapshot, brandName, trackedQuestions } = args;
  const out: GscInsight[] = [];

  const checks = snapshot.pageChecks;

  // 1. Lost ranking: clearly higher in the previous window.
  const dropped = droppedQueries(snapshot, brandName).slice(0, MAX_PER_KIND);
  const droppedKeys = new Set(dropped.map((r) => r.query));
  for (const r of dropped) {
    const query = cleanQuery(r.query);
    const page = r.page ? cleanQuery(displayPath(r.page), 100) : null;
    const advice = r.page ? onPageAdvice({ page: r.page, query: r.query, checks }) : null;
    const ranking = r.page ? rankingAdvice({ page: r.page, comparison: snapshot.rankComparisons?.[r.query] }) : null;
    const offPageOne = r.prev.position! <= 10 && r.cur.position! > 10;
    out.push({
      key: keyFor("dropped", r.query),
      kind: "dropped",
      title: `“${query}” fell from position ${pos(r.prev.position)} to ${pos(r.cur.position)} in ${snapshot.window.days} days${offPageOne ? ", off page one" : ""}.`,
      why: `It averaged position ${pos(r.prev.position)} over the previous ${snapshot.window.days} days (${fmt(r.prev.impressions)} impressions, ${fmt(r.prev.clicks)} clicks) and ${pos(r.cur.position)} now (${fmt(r.cur.impressions)} impressions, ${fmt(r.cur.clicks)} clicks). A fall like this usually follows a change to the page, a stronger page from a competitor, or a Google update, so find the cause before rewriting anything.`,
      evidence: [
        `pos. ${pos(r.prev.position)} → ${pos(r.cur.position)}`,
        `impr. ${fmt(r.prev.impressions)} → ${fmt(r.cur.impressions)}`,
        ...(page ? [page] : []),
        ...(ranking?.evidence ?? []),
      ],
      todo: [
        page
          ? `Check what changed on ${page} in the last eight weeks: copy, title, internal links, redirects, load speed.`
          : `Find which page used to rank for this and check what changed on it in the last eight weeks.`,
        ...(ranking ? ranking.todo : [`Search “${query}” and see which results now sit above you, and what they cover that you don't.`]),
        ...(advice && (checks?.pages[normalizePageUrl(r.page!)]?.ok ?? false) ? [advice.targeting, ...(advice.links ? [advice.links] : [])] : []),
      ],
      estimate: { value: `−${r.lost.toFixed(1)}`, label: `positions vs previous ${snapshot.window.days} days` },
      weight: droppedWeight(r),
      urls: r.page ? [r.page] : [],
    });
  }

  // 2. Striking distance (queries already reported as dropped are left out).
  for (const r of strikingDistance(snapshot, brandName).filter((r) => !droppedKeys.has(r.query)).slice(0, MAX_PER_KIND)) {
    const ctr = r.impressions > 0 ? r.clicks / r.impressions : 0;
    const target = r.position! > 10 ? 8 : 3;
    const gain = Math.max(0, r.impressions * (typicalCtr(target) - ctr));
    const page = pageName(r.page);
    const query = cleanQuery(r.query);
    const advice = onPageAdvice({ page: r.page, query: r.query, checks });
    const ranking = rankingAdvice({ page: r.page, comparison: snapshot.rankComparisons?.[r.query] });
    const facts = checks?.pages[normalizePageUrl(r.page)];
    // Structure step: from the comparison when there is one, else from the
    // page check, else the unverified reminder.
    const structure: string[] = ranking
      ? ranking.todo
      : facts?.ok && facts.hasFaq !== undefined
        ? facts.hasFaq && facts.hasTable
          ? advice.alreadyDone
            ? [`Search “${query}” and compare ${page} with the results above it: what they cover that it doesn't, and who links to them.`]
            : []
          : [`${cap(page)} has no ${[...(facts.hasFaq ? [] : ["FAQ"]), ...(facts.hasTable ? [] : ["comparison table"])].join(" or ")}. Add one: Google and AI answers both lift structured facts.`]
        : [`Add a short FAQ or comparison table: Google and AI answers both lift structured facts.`];
    out.push({
      key: keyFor("striking", r.query),
      kind: "striking",
      title: r.position! > 10
        ? `“${query}” sits at position ${pos(r.position)}, top of page two, with ${fmt(r.impressions)} impressions.`
        : `“${query}” ranks ${pos(r.position)}. A few places higher means far more clicks.`,
      why: r.position! > 10
        ? `Moving from page two to page one usually multiplies clicks several times. Gemini grounds its answers on Google results, so a better Google rank tends to help there too.`
        : `Most clicks go to the top three results. ${cap(page)} already ranks on page one for this, so small improvements pay off.`,
      evidence: [`pos. ${pos(r.position)}`, `${fmt(r.impressions)} impr.`, `CTR ${pct(ctr, 1)}`, cleanQuery(displayPath(r.page), 100), ...(ranking?.evidence ?? [])],
      todo: [advice.targeting, ...(advice.links ? [advice.links] : []), ...structure],
      estimate: { value: `+${fmt(gain)}`, label: "clicks / 28 days (estimate)" },
      weight: gain,
      urls: [r.page],
    });
  }

  // 3. Google ranks you, AI answers cite someone else.
  const gaps: GscInsight[] = [];
  const bestPages = new Map(bestPagePerQuery(snapshot.queryPages).map((r) => [r.query, r.page]));
  for (const q of trackedQuestions) {
    if (q.brandRate === null || !q.leader || q.leader.rate <= q.brandRate) continue;
    if (q.brandRate >= 0.3) continue;
    // Small gaps are noise at a few samples per question.
    if (q.leader.rate - q.brandRate < AI_GAP_MIN_POINTS / 100) continue;
    const m = matchQuery(q.text, snapshot.queries.current);
    if (!m || m.row.position === null || m.row.position > 10) continue;
    const gapPts = Math.round((q.leader.rate - q.brandRate) * 100);
    // The page that ranks, checked for the structure grounded models quote.
    const rankingPage = bestPages.get(m.row.key);
    const rankingFacts = rankingPage ? checks?.pages[normalizePageUrl(rankingPage)] : undefined;
    const structureStep =
      rankingPage && rankingFacts?.ok && rankingFacts.hasTable !== undefined
        ? rankingFacts.hasTable
          ? `${cap(pageName(rankingPage))}, the page that ranks, already has a comparison table, so the page isn't what's missing. Put the effort into the pages AI cites.`
          : `${cap(pageName(rankingPage))}, the page that ranks, has no comparison table (checked ${shortDate(checks!.checkedAt)}). Add one with a one-line answer above it: grounded models quote structured facts.`
        : `Add a comparison table and a one-line answer to your ranking page. Grounded models quote structured facts.`;
    gaps.push({
      key: keyFor("ai-gap", q.text),
      kind: "ai_gap",
      title: `You rank ${pos(m.row.position)} on Google for “${cleanQuery(m.row.key)}”, but AI answers cite ${q.leader.name} for “${q.text}”.`,
      why: `Google already trusts your page, so the content isn't the problem. AI answers lean on third-party listicles, reviews and comparison pages, and ${q.leader.name} is in them.`,
      evidence: [
        `Google pos. ${pos(m.row.position)}`,
        `${fmt(m.row.impressions)} impr.`,
        `AI cites you ${pct(q.brandRate)}`,
        `${q.leader.name} ${pct(q.leader.rate)}`,
      ],
      todo: [
        `Open this question in the Sources tab and pitch the pages AI answers cite most.`,
        structureStep,
      ],
      estimate: { value: `${gapPts} pts`, label: "AI citation gap" },
      weight: gapPts * 4,
      urls: [],
    });
  }
  out.push(...gaps.sort((a, b) => b.weight - a.weight).slice(0, MAX_PER_KIND));

  // 4. Shown inside Google's AI answers, rarely clicked.
  const pageCtr = new Map(snapshot.pages.current.map((p) => [p.key, p.impressions > 0 ? p.clicks / p.impressions : 0]));
  const absorbed = aiPageRows(snapshot)
    .filter((r) => r.impressions >= 100 && r.share >= 0.4)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, MAX_PER_KIND);
  for (const r of absorbed) {
    const aiCtr = r.impressions > 0 ? r.clicks / r.impressions : 0;
    const page = cleanQuery(displayPath(r.key), 100);
    out.push({
      key: keyFor("ai-absorbed", r.key),
      kind: "ai_absorbed",
      title: `${page} is mostly seen inside Google's AI answers: ${fmt(r.impressions)} AI impressions, ${fmt(r.clicks)} clicks.`,
      why: `${pct(r.share)} of this page's Google impressions happen in AI Overviews or AI Mode, where few people click (${pct(aiCtr, 1)} vs ${pct(pageCtr.get(r.key) ?? 0, 1)} for the page overall). The page is working as a source; what matters is whether the answer names you.`,
      evidence: [`${pct(r.share)} of impressions in AI answers`, `AI CTR ${pct(aiCtr, 1)}`, `${fmt(r.impressions)} AI impr.`],
      todo: [
        `Track the main search for this page as a question, so you can see whether AI answers mention ${brandName} by name.`,
        `Put the brand in the quotable part: a one-line definition or stat that includes ${brandName}.`,
        `Rewrite the meta description to offer what a summary can't (a tool, a template, a full comparison).`,
      ],
      estimate: { value: pct(r.share), label: "of its views are in AI answers" },
      weight: r.impressions * 0.03,
      urls: [r.key],
    });
  }

  // 5. Losing ground: clicks down, position held.
  const aiNow = new Map((snapshot.aiPages?.current ?? []).map((p) => [p.key, p.impressions]));
  const aiBefore = new Map((snapshot.aiPages?.previous ?? []).map((p) => [p.key, p.impressions]));
  const declining = decliningPages(snapshot);
  for (const { cur, prev } of declining) {
    const page = cleanQuery(displayPath(cur.key), 100);
    const lost = prev!.clicks - cur.clicks;
    const aiDelta = (aiNow.get(cur.key) ?? 0) - (aiBefore.get(cur.key) ?? 0);
    const aiRose = snapshot.aiPages !== null && aiDelta >= 100;
    const decliningFacts = checks?.pages[normalizePageUrl(cur.key)];
    out.push({
      key: keyFor("declining", cur.key),
      kind: "declining",
      title: `${page} lost ${pct(lost / prev!.clicks)} of its clicks while its position held.`,
      why: aiRose
        ? `Position barely moved, but its AI Overview / AI Mode impressions rose by ${fmt(aiDelta)}. Google is answering this on the results page, and searchers stop there.`
        : `Position barely moved, so the page didn't get worse. Either demand for its searches fell, or Google started answering them on the results page.`,
      evidence: [
        `clicks ${fmt(prev!.clicks)} → ${fmt(cur.clicks)}`,
        `pos. ${pos(prev!.position)} → ${pos(cur.position)}`,
        ...(snapshot.aiPages ? [`AI impr. ${fmt(aiBefore.get(cur.key) ?? 0)} → ${fmt(aiNow.get(cur.key) ?? 0)}`] : []),
      ],
      todo: [
        `Track the page's main search as a question to see who the AI answer cites.`,
        decliningFacts?.ok && decliningFacts.hasFaq === false && decliningFacts.hasTable === false
          ? `${cap(page)} has no FAQ or table (checked ${shortDate(checks!.checkedAt)}). Add the structured facts a summary lifts, and something it can't hold: current screenshots, data, a worked example.`
          : `Refresh the page with something a summary can't hold: current screenshots, data, a worked example.`,
      ],
      estimate: { value: `−${fmt(lost)}`, label: "clicks vs previous 28 days" },
      weight: lost,
      urls: [cur.key],
    });
  }

  // 6. Question-shaped searches you don't track.
  const trackedTexts = trackedQuestions.map((q) => q.text);
  const emergingSet = new Set(snapshot.emerging.map((e) => e.query));
  const untracked = snapshot.queries.current
    .filter(
      (q) =>
        q.impressions >= 20 &&
        isQuestionShaped(q.key) &&
        !isBrandedQuery(q.key, brandName) &&
        !trackedTexts.some((t) => similarity(t, q.key) >= 0.5),
    )
    .slice(0, 10);
  if (untracked.length > 0) {
    const total = untracked.reduce((s, q) => s + q.impressions, 0);
    out.push({
      key: "gsc:untracked-questions",
      kind: "untracked",
      title: `${untracked.length} question-style searches bring you Google impressions, but you don't track them as AI questions.`,
      why: `Long, question-shaped searches are the closest thing to what people ask ChatGPT. They're real demand, already proven on Google.`,
      evidence: [
        ...untracked.slice(0, 3).map((q) => `“${cleanQuery(q.key, 60)}”${emergingSet.has(q.key) ? " (new this week)" : ""}`),
        `${fmt(total)} impr. combined`,
      ],
      todo: [`Add them as tracked questions. The next run shows who AI answers cite for each.`],
      estimate: { value: String(untracked.length), label: "questions to add" },
      weight: total * 0.02,
      urls: [],
      queries: untracked.map((q) => cleanQuery(q.key, 200)),
    });
  }

  return out.sort((a, b) => b.weight - a.weight);
}
