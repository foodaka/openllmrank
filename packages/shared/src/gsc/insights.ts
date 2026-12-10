// Insights from a Search Console snapshot, joined with what openllmrank
// already knows about AI answers. Pure functions: every number the UI or
// the chat quotes is computed here, never by a model.
//
// Insight kinds:
//   striking          a query whose best page sits at position 5-20 with real demand
//   ai_gap            Google ranks you for a tracked question, AI answers cite a rival
//   ai_absorbed       a page Google mostly shows inside AI Overviews / AI Mode, rarely clicked
//   declining         a page that lost clicks while its position held
//   untracked         question-shaped searches you get impressions for but don't track

import { createHash } from "node:crypto";
import type { AiRow, GscSnapshot, KeyedRow, QueryPageRow } from "./snapshot";

export type InsightKind = "striking" | "ai_gap" | "ai_absorbed" | "declining" | "untracked";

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

  // 1. Striking distance.
  for (const r of strikingDistance(snapshot, brandName).slice(0, MAX_PER_KIND)) {
    const ctr = r.impressions > 0 ? r.clicks / r.impressions : 0;
    const target = r.position! > 10 ? 8 : 3;
    const gain = Math.max(0, r.impressions * (typicalCtr(target) - ctr));
    const page = cleanQuery(displayPath(r.page), 100);
    const query = cleanQuery(r.query);
    out.push({
      key: keyFor("striking", r.query),
      kind: "striking",
      title: r.position! > 10
        ? `“${query}” sits at position ${pos(r.position)}, top of page two, with ${fmt(r.impressions)} impressions.`
        : `“${query}” ranks ${pos(r.position)}. A few places higher means far more clicks.`,
      why: r.position! > 10
        ? `Moving from page two to page one usually multiplies clicks several times. Gemini grounds its answers on Google results, so a better Google rank tends to help there too.`
        : `Most clicks go to the top three results. ${page} already ranks on page one for this, so small improvements pay off.`,
      evidence: [`pos. ${pos(r.position)}`, `${fmt(r.impressions)} impr.`, `CTR ${pct(ctr, 1)}`, page],
      todo: [
        `Make sure ${page} answers “${query}” directly in its title, H1 and first paragraph.`,
        `Link to ${page} from your most-visited pages with anchor text close to the search.`,
        `Add a short FAQ or comparison table: Google and AI answers both lift structured facts.`,
      ],
      estimate: { value: `+${fmt(gain)}`, label: "clicks / 28 days (estimate)" },
      weight: gain,
      urls: [r.page],
    });
  }

  // 2. Google ranks you, AI answers cite someone else.
  const gaps: GscInsight[] = [];
  for (const q of trackedQuestions) {
    if (q.brandRate === null || !q.leader || q.leader.rate <= q.brandRate) continue;
    if (q.brandRate >= 0.3) continue;
    // Small gaps are noise at a few samples per question.
    if (q.leader.rate - q.brandRate < AI_GAP_MIN_POINTS / 100) continue;
    const m = matchQuery(q.text, snapshot.queries.current);
    if (!m || m.row.position === null || m.row.position > 10) continue;
    const gapPts = Math.round((q.leader.rate - q.brandRate) * 100);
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
        `Add a comparison table and a one-line answer to your ranking page. Grounded models quote structured facts.`,
      ],
      estimate: { value: `${gapPts} pts`, label: "AI citation gap" },
      weight: gapPts * 4,
      urls: [],
    });
  }
  out.push(...gaps.sort((a, b) => b.weight - a.weight).slice(0, MAX_PER_KIND));

  // 3. Shown inside Google's AI answers, rarely clicked.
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

  // 4. Losing ground: clicks down, position held.
  const prevPages = new Map(snapshot.pages.previous.map((p) => [p.key, p]));
  const aiNow = new Map((snapshot.aiPages?.current ?? []).map((p) => [p.key, p.impressions]));
  const aiBefore = new Map((snapshot.aiPages?.previous ?? []).map((p) => [p.key, p.impressions]));
  const declining = snapshot.pages.current
    .map((p) => ({ cur: p, prev: prevPages.get(p.key) }))
    .filter(({ cur, prev }) =>
      prev &&
      prev.clicks >= 20 &&
      cur.clicks <= prev.clicks * 0.7 &&
      cur.position !== null &&
      prev.position !== null &&
      cur.position - prev.position <= 1.5,
    )
    .sort((a, b) => (b.prev!.clicks - b.cur.clicks) - (a.prev!.clicks - a.cur.clicks))
    .slice(0, MAX_PER_KIND);
  for (const { cur, prev } of declining) {
    const page = cleanQuery(displayPath(cur.key), 100);
    const lost = prev!.clicks - cur.clicks;
    const aiDelta = (aiNow.get(cur.key) ?? 0) - (aiBefore.get(cur.key) ?? 0);
    const aiRose = snapshot.aiPages !== null && aiDelta >= 100;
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
        `Refresh the page with something a summary can't hold: current screenshots, data, a worked example.`,
      ],
      estimate: { value: `−${fmt(lost)}`, label: "clicks vs previous 28 days" },
      weight: lost,
      urls: [cur.key],
    });
  }

  // 5. Question-shaped searches you don't track.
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
