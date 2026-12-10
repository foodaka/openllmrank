// Starting a brand from Search Console: what a chosen property tells us
// before the brand exists. Pure helpers plus one light fetch (28 days of
// queries); the full 16-month snapshot waits until the brand is saved.

import { GscClient, type GscRow } from "./client";
import { latestCompleteDate, windowEnding } from "./dates";
import { cleanQuery, isBrandedQuery, isQuestionShaped, similarity } from "./insights";

/** OAuth state brandId for a connection started from the add-brand page. */
export const NEW_BRAND_STATE = "new";

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

function hostOf(siteUrl: string): string | null {
  const raw = siteUrl.startsWith("sc-domain:") ? `https://${siteUrl.slice("sc-domain:".length)}` : siteUrl;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

/** The public website behind a property: sc-domain:acme.com → https://acme.com */
export function websiteFromSiteUrl(siteUrl: string): string | null {
  const host = hostOf(siteUrl);
  return host ? `https://${host}` : null;
}

/**
 * The word in the hostname that is most likely the brand, for telling
 * branded searches apart before we know the brand's name:
 * app.acme.co.uk → "acme".
 */
export function brandWordFromSiteUrl(siteUrl: string): string {
  const host = hostOf(siteUrl);
  if (!host) return "";
  const labels = host.replace(/^www\./, "").split(".").slice(0, -1);
  if (labels.length > 1 && SECOND_LEVEL.has(labels[labels.length - 1]!)) labels.pop();
  return labels[labels.length - 1] ?? "";
}

export type DraftQuery = {
  query: string;
  clicks: number;
  impressions: number;
  position: number | null;
  /** Reads like something a person would ask an AI assistant. */
  questionShaped: boolean;
};

export const DRAFT_QUERY_LIMIT = 12;
const DRAFT_MIN_IMPRESSIONS = 5;

/**
 * The searches worth showing on the add-brand form: non-branded, biggest
 * first, question-shaped ones ahead of bare keywords, near-duplicates
 * dropped. Query text is public input, so it is cleaned here.
 */
export function pickDraftQueries(rows: GscRow[], brandWord: string, limit = DRAFT_QUERY_LIMIT): DraftQuery[] {
  const candidates = rows
    .map((r) => ({
      query: cleanQuery(r.keys[0] ?? "", 200),
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position ?? null,
    }))
    .filter((r) => r.query.length >= 4 && r.impressions >= DRAFT_MIN_IMPRESSIONS && !isBrandedQuery(r.query, brandWord))
    .map((r) => ({ ...r, questionShaped: isQuestionShaped(r.query) }))
    .sort((a, b) => Number(b.questionShaped) - Number(a.questionShaped) || b.impressions - a.impressions);

  const picked: DraftQuery[] = [];
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (picked.some((p) => similarity(p.query, c.query) >= 0.6)) continue;
    picked.push(c);
  }
  return picked;
}

/** The last 28 complete days of queries for a property, picked for the form. */
export async function fetchDraftQueries(args: {
  client: GscClient;
  siteUrl: string;
  now?: Date;
  limit?: number;
}): Promise<DraftQuery[]> {
  const window = windowEnding(latestCompleteDate(args.now), 28);
  const rows = await args.client.query(args.siteUrl, {
    startDate: window.start,
    endDate: window.end,
    dimensions: ["query"],
    rowLimit: 1000,
  });
  return pickDraftQueries(rows, brandWordFromSiteUrl(args.siteUrl), args.limit);
}
