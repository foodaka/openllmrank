import { normalizeHostname, registrableDomain, type SourceAnatomy } from "./insights";

export type PageInspectionResult = {
  brandMentioned: boolean;
  competitorsMentioned: string[];
  excerpt: string | null;
};

/**
 * Strip scripts, styles, SVGs, and HTML tags to clean readable body text.
 * Used for deterministic third-party page verification at $0 LLM cost.
 */
export function stripHtmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTermRegex(terms: string[]): RegExp | null {
  const cleaned = terms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length);
  if (cleaned.length === 0) return null;
  const pattern = cleaned.map((t) => `\\b${escapeRegex(t)}\\b`).join("|");
  return new RegExp(pattern, "i");
}

function extractExcerptAround(text: string, index: number, matchLen: number): string {
  const start = Math.max(0, index - 65);
  const end = Math.min(text.length, index + matchLen + 85);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

/**
 * Inspect fetched HTML from a cited third-party page to determine whether the
 * brand (or its domain/aliases) and tracked competitors actually appear in the
 * page body — eliminating false "Not detected" labels from metadata-only checks.
 */
export function inspectPageHtmlForBrands(args: {
  html: string;
  brandName: string;
  brandAliases?: string[];
  brandWebsite?: string | null;
  competitors: Array<{ name: string; aliases?: string[]; website?: string | null }>;
}): PageInspectionResult {
  const text = stripHtmlToText(args.html);
  const rawLower = args.html.toLowerCase();

  const brandTerms = [args.brandName, ...(args.brandAliases ?? [])];
  const ownHost = normalizeHostname(args.brandWebsite);
  const ownReg = ownHost ? registrableDomain(ownHost) : null;

  const brandRe = buildTermRegex(brandTerms);
  const brandMatch = brandRe ? brandRe.exec(text) : null;
  const ownDomainInHtml = Boolean(
    ownReg && ownReg.length >= 4 && rawLower.includes(ownReg.toLowerCase()),
  );
  const brandMentioned = Boolean(brandMatch || ownDomainInHtml);

  let excerpt: string | null = null;
  if (brandMatch) {
    excerpt = extractExcerptAround(text, brandMatch.index, brandMatch[0].length);
  }

  const competitorsMentioned: string[] = [];
  for (const comp of args.competitors) {
    const compTerms = [comp.name, ...(comp.aliases ?? [])];
    const compRe = buildTermRegex(compTerms);
    const compMatch = compRe ? compRe.exec(text) : null;
    const compHost = normalizeHostname(comp.website);
    const compReg = compHost ? registrableDomain(compHost) : null;
    const compDomainHit = Boolean(
      compReg && compReg.length >= 4 && rawLower.includes(compReg.toLowerCase()),
    );
    if (compMatch || compDomainHit) {
      competitorsMentioned.push(comp.name);
      if (!excerpt && compMatch) {
        excerpt = extractExcerptAround(text, compMatch.index, compMatch[0].length);
      }
    }
  }

  return {
    brandMentioned,
    competitorsMentioned,
    excerpt,
  };
}

/**
 * Select the highest-impact cited third-party URLs worth fetching and verifying.
 * Skips own/competitor domains and domain-only Gemini grounding placeholders.
 */
export function pickThirdPartyUrlsToVerify(
  anatomy: SourceAnatomy,
  maxUrls = 8,
): Array<{ url: string; domain: string }> {
  const picked: Array<{ url: string; domain: string }> = [];
  const seen = new Set<string>();

  for (const src of anatomy.topSources) {
    if (picked.length >= maxUrls) break;
    if (src.category === "own" || src.category === "competitor") continue;
    // Domain-only buckets come from vertexaisearch redirects without a concrete page URL.
    if (src.key.startsWith("domain:")) continue;
    if (seen.has(src.url)) continue;
    try {
      const parsed = new URL(src.url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      if (parsed.hostname.includes("vertexaisearch.cloud.google.com")) continue;
    } catch {
      continue;
    }
    seen.add(src.url);
    picked.push({ url: src.url, domain: src.domain });
  }

  return picked;
}
