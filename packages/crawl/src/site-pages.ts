// The page list of a brand's own site, from the sitemaps its robots.txt
// declares (or /sitemap.xml). Report actions use it to say "improve this
// page" instead of telling a brand to publish a page it already has.
//
// Best effort: any failure, or running past the deadline, returns [] so the
// caller falls back to its old wording.

import { guardedFetch, GuardedFetchError, type GuardedFetchOptions } from "./guarded-fetch";
import { analyzeRobots } from "./robots";
import { fetchSitemaps } from "./sitemap";

export type SitePagesOptions = {
  /** Deadline for the whole lookup, robots.txt included. */
  totalTimeoutMs?: number;
  fetch?: GuardedFetchOptions;
};

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

export async function fetchSitePages(siteUrl: string, options: SitePagesOptions = {}): Promise<string[]> {
  let origin: string;
  try {
    const url = new URL(/^https?:\/\//i.test(siteUrl) ? siteUrl : `https://${siteUrl}`);
    origin = url.origin;
  } catch {
    return [];
  }
  const fetchOpts: GuardedFetchOptions = { timeoutMs: 4_000, ...options.fetch };

  const lookup = async (): Promise<string[]> => {
    let robotsContent: string | null = null;
    try {
      const res = await guardedFetch(`${origin}/robots.txt`, fetchOpts);
      robotsContent = res.status === 200 ? res.body : null;
    } catch (err) {
      if (!(err instanceof GuardedFetchError)) throw err;
    }
    const robots = analyzeRobots(`${origin}/robots.txt`, robotsContent);
    const guessed = robots.sitemaps.length > 0 ? [] : [`${origin}/sitemap.xml`];
    const sitemap = await fetchSitemaps(
      robots.sitemaps.length > 0 ? robots.sitemaps : guessed,
      fetchOpts,
      guessed,
    );
    // Same site only (www and apex count as one): a sitemap can list anything.
    const host = bareHost(new URL(origin).hostname);
    return sitemap.urls.filter((u) => {
      try {
        return bareHost(new URL(u).hostname) === host;
      } catch {
        return false;
      }
    });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<string[]>((resolve) => {
    timer = setTimeout(() => resolve([]), options.totalTimeoutMs ?? 8_000);
  });
  try {
    return await Promise.race([lookup().catch(() => []), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
