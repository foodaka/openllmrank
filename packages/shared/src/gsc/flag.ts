// Feature flag for the Google Search Console integration.
//
// Off for everyone except the emails in GOOGLE_SEARCH_BETA_EMAILS
// (comma-separated). Unset means the built-in beta list. Set it to "none"
// to switch the feature off entirely without a deploy of code.
//
// Every surface checks this: the dashboard page and sidebar link, the
// connect/sync/disconnect API routes, the report chat's Google tools, the
// brand Actions merge, and the worker's nightly sync.

const DEFAULT_BETA_EMAILS = ["mark@stepracers.com"];

export function googleSearchBetaEmails(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.GOOGLE_SEARCH_BETA_EMAILS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_BETA_EMAILS;
  if (raw.trim().toLowerCase() === "none") return [];
  return raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export function isGoogleSearchEnabled(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!email) return false;
  return googleSearchBetaEmails(env).includes(email.trim().toLowerCase());
}
