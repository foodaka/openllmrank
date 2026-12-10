// Search Console date math.
//
// Search Console dates are Pacific Time calendar days, and the most recent
// ~3 days are incomplete. A window that ends today looks like a traffic drop,
// so every window ends GSC_DATA_LAG_DAYS before today (PT). Windows are
// inclusive on both ends: "28 days" means end-27 .. end.
//
// Lessons from OpenSEO (MIT, every-app/open-seo), whose bugs we avoid here:
// exact inclusive windows (#1029) and the 16-month history floor.

export const GSC_DATA_LAG_DAYS = 3;
/** Search Console keeps 16 months of data. */
export const GSC_MAX_LOOKBACK_MONTHS = 16;
/** Generative AI scope data exists from this date (Google's API docs). */
export const GSC_GENERATIVE_AI_START = "2026-05-18";

export type DateWindow = { start: string; end: string };

/** Today's calendar date in Pacific Time, as YYYY-MM-DD. */
export function pacificToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string): number {
  return Math.round(
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
  );
}

/** The newest date worth asking for: today (PT) minus the data lag. */
export function latestCompleteDate(now: Date = new Date()): string {
  return addDays(pacificToday(now), -GSC_DATA_LAG_DAYS);
}

/** An inclusive window of `days` days ending at `end`. */
export function windowEnding(end: string, days: number): DateWindow {
  return { start: addDays(end, -(days - 1)), end };
}

/** The window of the same length immediately before `w`. */
export function previousWindow(w: DateWindow): DateWindow {
  const length = daysBetween(w.start, w.end) + 1;
  const end = addDays(w.start, -1);
  return windowEnding(end, length);
}

/** The oldest date Search Console still serves, relative to `end`. */
export function lookbackFloor(end: string): string {
  const d = new Date(`${end}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - GSC_MAX_LOOKBACK_MONTHS);
  return addDays(d.toISOString().slice(0, 10), 1);
}

/** Every date from start to end inclusive, for filling gaps in a series. */
export function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
