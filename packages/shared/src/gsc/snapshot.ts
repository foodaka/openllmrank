// One Search Console snapshot: everything the Google Search page, the
// insights and the report chat need, fetched in one go and stored as JSON.
//
// The nightly sync (worker) and "Sync now" (web) both call
// fetchGscSnapshot() and store the result, so there is one fetch path and
// one shape. Rows are capped before storage (biggest by impressions), but
// fetched with a large row limit first so low-click rows are not lost.

import type { RankComparisons } from "./compare";
import type { PageChecks } from "./page-check";
import { GscClient, GscError, GSC_MAX_ROW_LIMIT, type GscRow } from "./client";
import {
  GSC_GENERATIVE_AI_START,
  addDays,
  eachDate,
  latestCompleteDate,
  lookbackFloor,
  previousWindow,
  windowEnding,
  type DateWindow,
} from "./dates";

export const SNAPSHOT_VERSION = 1;
export const SNAPSHOT_WINDOW_DAYS = 28;

const CAP = {
  queries: 5000,
  pages: 2000,
  queryPages: 5000,
  aiPages: 1000,
  emerging: 25,
} as const;

export type Metric = { clicks: number; impressions: number; ctr: number; position: number | null };
export type KeyedRow = { key: string; clicks: number; impressions: number; position: number | null };
export type QueryPageRow = { query: string; page: string; clicks: number; impressions: number; position: number | null };
export type DailyPoint = { date: string; clicks: number; impressions: number; position: number | null };
export type AiRow = { key: string; clicks: number; impressions: number };

export type GscSnapshot = {
  version: typeof SNAPSHOT_VERSION;
  siteUrl: string;
  fetchedAt: string;
  window: { current: DateWindow; previous: DateWindow; days: number };
  /** Daily series over Search Console's full 16 months, gaps filled with zeros. */
  daily: DailyPoint[];
  /** Daily AI Overviews / AI Mode series since GSC_GENERATIVE_AI_START, or null if unavailable. */
  dailyAi: { date: string; clicks: number; impressions: number }[] | null;
  totals: { current: Metric; previous: Metric };
  aiTotals: { current: Omit<Metric, "position">; previous: Omit<Metric, "position"> } | null;
  /** Google's own branded split; null when Google has not classified the property. */
  branded: {
    current: { branded: Metric; nonBranded: Metric };
    previous: { branded: Metric; nonBranded: Metric };
  } | null;
  /** *Complete: false when Google or our cap cut the list, so a missing key proves nothing. */
  queries: { current: KeyedRow[]; previous: KeyedRow[]; currentComplete: boolean; previousComplete: boolean };
  pages: { current: KeyedRow[]; previous: KeyedRow[]; currentComplete: boolean; previousComplete: boolean };
  queryPages: QueryPageRow[];
  aiPages: { current: AiRow[]; previous: AiRow[] } | null;
  /** Queries seen in the last 7 days but not in the 28 days before. */
  emerging: { query: string; clicks: number; impressions: number }[];
  /** Non-fatal problems (e.g. a part Google would not serve). */
  warnings: string[];
  /**
   * Live-page facts for the pages the insights are about, fetched after the
   * Search Console data. Absent on snapshots stored before this existed and
   * when the check was skipped or failed.
   */
  pageChecks?: PageChecks | null;
  /**
   * For the top flagged searches: the pages ranking above the customer's
   * and what they have that it doesn't. Keyed by search. Absent when no
   * search-results provider is configured.
   */
  rankComparisons?: RankComparisons | null;
  /**
   * The country with the most clicks (then impressions) in the current window, as Search
   * Console's lowercase ISO-3 code ("usa"). The ranking comparison looks up
   * Google's results for this country.
   */
  topCountry?: string | null;
};

function metricOf(rows: { clicks: number; impressions: number; position?: number | null }[]): Metric {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  let positioned = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    if (typeof r.position === "number" && r.position > 0) {
      weighted += r.position * r.impressions;
      positioned += r.impressions;
    }
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: positioned > 0 ? weighted / positioned : null,
  };
}

function keyed(rows: GscRow[], cap: number): KeyedRow[] {
  return rows
    .map((r) => ({ key: r.keys[0] ?? "", clicks: r.clicks, impressions: r.impressions, position: r.position ?? null }))
    .filter((r) => r.key)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, cap);
}

function aiRows(rows: GscRow[], cap: number): AiRow[] {
  return rows
    .map((r) => ({ key: r.keys[0] ?? "", clicks: r.clicks, impressions: r.impressions }))
    .filter((r) => r.key)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, cap);
}

function inWindow(points: DailyPoint[], w: DateWindow): DailyPoint[] {
  return points.filter((p) => p.date >= w.start && p.date <= w.end);
}

/** Run a part of the snapshot; auth/api failures abort, anything else becomes a warning. */
async function optional<T>(label: string, warnings: string[], fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof GscError && (e.kind === "auth" || e.kind === "api_disabled")) throw e;
    warnings.push(`${label}: ${(e as Error).message}`);
    return null;
  }
}

export async function fetchGscSnapshot(args: {
  client: GscClient;
  siteUrl: string;
  now?: Date;
}): Promise<GscSnapshot> {
  const { client, siteUrl } = args;
  const now = args.now ?? new Date();
  const end = latestCompleteDate(now);
  const current = windowEnding(end, SNAPSHOT_WINDOW_DAYS);
  const previous = previousWindow(current);
  const floor = lookbackFloor(end);
  const aiStart = GSC_GENERATIVE_AI_START > floor ? GSC_GENERATIVE_AI_START : floor;
  const warnings: string[] = [];
  const web = { type: "web" as const };

  // The daily series is required: if this fails, the whole sync fails.
  const dailyRows = await client.queryAll(siteUrl, { ...web, startDate: floor, endDate: end, dimensions: ["date"] }, 1000);

  const [qCur, qPrev, pCur, pPrev, qp, aiCur, aiPrev, aiDaily, brCur, brPrev, recent, baseline] = await Promise.all([
    client.queryAll(siteUrl, { ...web, ...dates(current), dimensions: ["query"] }),
    client.queryAll(siteUrl, { ...web, ...dates(previous), dimensions: ["query"] }),
    client.queryAll(siteUrl, { ...web, ...dates(current), dimensions: ["page"] }),
    client.queryAll(siteUrl, { ...web, ...dates(previous), dimensions: ["page"] }),
    client.queryAll(siteUrl, { ...web, ...dates(current), dimensions: ["query", "page"] }),
    optional("AI pages", warnings, () =>
      client.queryAll(siteUrl, { ...web, scope: "generativeAi", ...dates(current), dimensions: ["page"] }, 5000)),
    optional("AI pages (previous)", warnings, () =>
      client.queryAll(siteUrl, { ...web, scope: "generativeAi", ...dates(previous), dimensions: ["page"] }, 5000)),
    aiStart <= end
      ? optional("AI daily", warnings, () =>
          client.queryAll(siteUrl, { ...web, scope: "generativeAi", startDate: aiStart, endDate: end, dimensions: ["date"] }, 1000))
      : Promise.resolve(null),
    optional("branded split", warnings, () =>
      client.query(siteUrl, { ...web, ...dates(current), dimensions: ["brandedClassification"], rowLimit: 10 })),
    optional("branded split (previous)", warnings, () =>
      client.query(siteUrl, { ...web, ...dates(previous), dimensions: ["brandedClassification"], rowLimit: 10 })),
    client.queryAll(siteUrl, { ...web, startDate: addDays(end, -6), endDate: end, dimensions: ["query"] }, 5000),
    client.queryAll(siteUrl, { ...web, startDate: addDays(end, -34), endDate: addDays(end, -7), dimensions: ["query"] }),
  ]);

  // Daily: fill missing days so the chart's x-axis doesn't shrink.
  const byDate = new Map(dailyRows.rows.map((r) => [r.keys[0]!, r]));
  const daily: DailyPoint[] = eachDate(floor, end).map((date) => {
    const r = byDate.get(date);
    return { date, clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0, position: r?.position ?? null };
  });

  let dailyAi: GscSnapshot["dailyAi"] = null;
  if (aiDaily) {
    const aiByDate = new Map(aiDaily.rows.map((r) => [r.keys[0]!, r]));
    dailyAi = eachDate(aiStart, end).map((date) => ({
      date,
      clicks: aiByDate.get(date)?.clicks ?? 0,
      impressions: aiByDate.get(date)?.impressions ?? 0,
    }));
  }

  const aiTotal = (w: DateWindow) => {
    if (!dailyAi) return null;
    const m = metricOf(dailyAi.filter((p) => p.date >= w.start && p.date <= w.end));
    return { clicks: m.clicks, impressions: m.impressions, ctr: m.ctr };
  };
  const aiCurTotal = aiTotal(current);
  const aiPrevTotal = aiTotal(previous);

  const brandedSplit = (rows: GscRow[] | null) => {
    if (!rows || rows.length === 0) return null;
    const pick = (label: string) => metricOf(rows.filter((r) => r.keys[0]?.toUpperCase() === label));
    return { branded: pick("BRANDED"), nonBranded: pick("NON_BRANDED") };
  };
  const brandedCur = brandedSplit(brCur);
  const brandedPrev = brandedSplit(brPrev);

  // Emerging: in the last 7 days, absent from the 28 before. When the
  // baseline hit the row cap, a "missing" query may just be past the cap,
  // so re-check the top candidates one by one before calling them new.
  const seen = new Set(baseline.rows.map((r) => r.keys[0]));
  let emergingCandidates = recent.rows
    .filter((r) => r.impressions >= 10 && !seen.has(r.keys[0]) && !/\b(site|inurl|intitle):/i.test(r.keys[0] ?? ""))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, CAP.emerging);
  if (baseline.truncated) {
    const confirmed: GscRow[] = [];
    for (let i = 0; i < emergingCandidates.length; i += 5) {
      const batch = emergingCandidates.slice(i, i + 5);
      const checks = await Promise.all(
        batch.map((r) =>
          client.query(siteUrl, {
            ...web,
            startDate: addDays(end, -34),
            endDate: addDays(end, -7),
            dimensions: ["query"],
            filters: [{ dimension: "query", expression: r.keys[0]! }],
            rowLimit: 1,
          }),
        ),
      );
      batch.forEach((r, j) => {
        if ((checks[j] ?? []).length === 0) confirmed.push(r);
      });
    }
    emergingCandidates = confirmed;
  }

  const countries = await optional("top country", warnings, () =>
    client.query(siteUrl, { ...web, ...dates(current), dimensions: ["country"], rowLimit: 25 }));
  const topCountry = [...(countries ?? [])].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)[0]?.keys[0]?.toLowerCase() ?? null;

  return {
    version: SNAPSHOT_VERSION,
    siteUrl,
    topCountry,
    fetchedAt: now.toISOString(),
    window: { current, previous, days: SNAPSHOT_WINDOW_DAYS },
    daily,
    dailyAi,
    totals: { current: metricOf(inWindow(daily, current)), previous: metricOf(inWindow(daily, previous)) },
    aiTotals: aiCurTotal && aiPrevTotal ? { current: aiCurTotal, previous: aiPrevTotal } : null,
    branded: brandedCur && brandedPrev ? { current: brandedCur, previous: brandedPrev } : null,
    queries: {
      current: keyed(qCur.rows, CAP.queries),
      previous: keyed(qPrev.rows, CAP.queries),
      currentComplete: complete(qCur, CAP.queries),
      previousComplete: complete(qPrev, CAP.queries),
    },
    pages: {
      current: keyed(pCur.rows, CAP.pages),
      previous: keyed(pPrev.rows, CAP.pages),
      currentComplete: complete(pCur, CAP.pages),
      previousComplete: complete(pPrev, CAP.pages),
    },
    queryPages: qp.rows
      .map((r) => ({ query: r.keys[0] ?? "", page: r.keys[1] ?? "", clicks: r.clicks, impressions: r.impressions, position: r.position ?? null }))
      .filter((r) => r.query && r.page)
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, CAP.queryPages),
    aiPages: aiCur && aiPrev ? { current: aiRows(aiCur.rows, CAP.aiPages), previous: aiRows(aiPrev.rows, CAP.aiPages) } : null,
    emerging: emergingCandidates.map((r) => ({ query: r.keys[0]!, clicks: r.clicks, impressions: r.impressions })),
    warnings,
  };
}

function complete(r: { rows: GscRow[]; truncated: boolean }, cap: number): boolean {
  return !r.truncated && r.rows.length <= cap;
}

function dates(w: DateWindow): { startDate: string; endDate: string } {
  return { startDate: w.start, endDate: w.end };
}

export { GSC_MAX_ROW_LIMIT };
