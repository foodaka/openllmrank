import { fetchSitePages } from "@openllmrank/crawl";

// The brand's own page list for report actions ("improve this page" instead
// of "publish a new one"). Read from its sitemap on first use and kept per
// server instance for a few hours, so a report view pays for it at most once.
// Never throws: no website, no sitemap or a slow site all give [].

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { pages: string[]; at: number }>();

export async function ownSitePages(website: string | null | undefined): Promise<string[]> {
  if (!website) return [];
  const key = website.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.pages;
  const pages = await fetchSitePages(website, { totalTimeoutMs: 5_000 }).catch(() => []);
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(key, { pages, at: Date.now() });
  return pages;
}
