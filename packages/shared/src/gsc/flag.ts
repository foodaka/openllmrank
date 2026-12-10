// Feature flag for the Google Search Console integration.
//
// GOOGLE_SEARCH_BETA_EMAILS controls who gets it:
//   unset / ""        the built-in beta list (DEFAULT_BETA_EMAILS)
//   "a@x.com,b@y.com" only these emails
//   "*" or "all"      every signed-in user (confirmed email still required)
//   "none"            nobody, without a code deploy
//
// Every surface checks this: the dashboard page and sidebar link, the
// connect/sync/disconnect API routes, the report chat's Google tools, the
// brand Actions merge, and the worker's nightly sync.

const DEFAULT_BETA_EMAILS = ["mark@stepracers.com"];
const OPEN_VALUES = new Set(["*", "all", "everyone"]);

/** True when the feature is on for every signed-in user. */
export function googleSearchOpenToAll(env: Record<string, string | undefined> = process.env): boolean {
  return OPEN_VALUES.has((env.GOOGLE_SEARCH_BETA_EMAILS ?? "").trim().toLowerCase());
}

/** The allowlist; empty when the feature is off or open to all (check googleSearchOpenToAll first). */
export function googleSearchBetaEmails(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.GOOGLE_SEARCH_BETA_EMAILS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_BETA_EMAILS;
  const value = raw.trim().toLowerCase();
  if (value === "none" || OPEN_VALUES.has(value)) return [];
  return raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export function isGoogleSearchEnabled(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!email) return false;
  if (googleSearchOpenToAll(env)) return true;
  return googleSearchBetaEmails(env).includes(email.trim().toLowerCase());
}
