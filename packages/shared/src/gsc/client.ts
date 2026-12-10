// Search Console API client: sites.list and searchAnalytics.query.
//
// Request rules learned from OpenSEO (MIT, every-app/open-seo):
//   - Filters go inside dimensionFilterGroups[{groupType:"and"}]. Google
//     silently ignores a top-level `filters` field.
//   - Rows come back sorted by clicks. Low-click rows (the ones striking
//     distance needs) only show up with a large rowLimit, so page up to 25k.
//   - Position can't be filtered server-side; filter after fetching.
//   - scope "generativeAi" only works for web, webMultimodal and discover,
//     has no query dimension and returns no position.
//   - brandedClassification can't be combined with a query filter.
//   - A 403 SERVICE_DISABLED means the API is off in the Google project:
//     a setup problem, not a dead grant.

export type GscErrorKind = "auth" | "api_disabled" | "rate_limited" | "upstream" | "invalid";

export class GscError extends Error {
  constructor(public kind: GscErrorKind, message: string) {
    super(message);
    this.name = "GscError";
  }
}

export type GscDimension = "date" | "query" | "page" | "country" | "device" | "searchAppearance" | "brandedClassification";
export type GscSearchType = "web" | "image" | "video" | "news" | "discover" | "googleNews" | "webMultimodal";
export type GscScope = "overall" | "generativeAi";

export type GscFilter = {
  dimension: GscDimension;
  operator?: "equals" | "notEquals" | "contains" | "notContains";
  expression: string;
};

export type SearchAnalyticsInput = {
  startDate: string;
  endDate: string;
  dimensions?: GscDimension[];
  type?: GscSearchType;
  scope?: GscScope;
  filters?: GscFilter[];
  rowLimit?: number;
  startRow?: number;
  dataState?: "all" | "final";
};

export type GscRow = {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  /** Omitted by Google for discover, googleNews and scope generativeAi. */
  position?: number;
};

export const GSC_MAX_ROW_LIMIT = 25_000;
const GENERATIVE_AI_TYPES: GscSearchType[] = ["web", "webMultimodal", "discover"];
const API = "https://www.googleapis.com/webmasters/v3";
const REQUEST_TIMEOUT_MS = 60_000;

export function buildSearchAnalyticsRequest(input: SearchAnalyticsInput): Record<string, unknown> {
  const type = input.type ?? "web";
  const generativeAi = input.scope === "generativeAi";
  if (generativeAi && !GENERATIVE_AI_TYPES.includes(type)) {
    throw new GscError("invalid", `scope generativeAi is not available for type ${type}`);
  }
  const dimensions = input.dimensions ?? [generativeAi ? "page" : "query"];
  if (generativeAi && dimensions.includes("query")) {
    throw new GscError("invalid", "Google does not report queries for generative AI features");
  }
  const filters = input.filters ?? [];
  if (filters.some((f) => f.dimension === "brandedClassification") && filters.some((f) => f.dimension === "query")) {
    throw new GscError("invalid", "brandedClassification can't be combined with a query filter");
  }
  const body: Record<string, unknown> = {
    startDate: input.startDate,
    endDate: input.endDate,
    dimensions,
    type,
    rowLimit: Math.min(Math.max(1, input.rowLimit ?? 1000), GSC_MAX_ROW_LIMIT),
    startRow: input.startRow ?? 0,
    dataState: input.dataState ?? "all",
  };
  if (generativeAi) body.scope = "generativeAi";
  if (filters.length > 0) {
    body.dimensionFilterGroups = [
      {
        groupType: "and",
        filters: filters.map((f) => ({ dimension: f.dimension, operator: f.operator ?? "equals", expression: f.expression })),
      },
    ];
  }
  return body;
}

export type GscSite = { siteUrl: string; permissionLevel: string };

export type GscClientOptions = {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
};

async function classify(res: Response): Promise<GscError> {
  const text = await res.text().catch(() => "");
  if (res.status === 403 && text.includes("SERVICE_DISABLED")) {
    return new GscError("api_disabled", "The Search Console API is turned off in the Google Cloud project.");
  }
  if (res.status === 401 || res.status === 403) {
    return new GscError("auth", `Google refused access (${res.status}). Reconnect Search Console.`);
  }
  if (res.status === 429) return new GscError("rate_limited", "Google rate limit reached. Try again later.");
  if (res.status === 400) return new GscError("invalid", `Google rejected the request: ${text.slice(0, 300)}`);
  return new GscError("upstream", `Search Console error ${res.status}: ${text.slice(0, 200)}`);
}

export class GscClient {
  private fetchImpl: typeof fetch;
  constructor(private opts: GscClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    const token = await this.opts.getAccessToken();
    let res: Response;
    try {
      res = await this.fetchImpl(`${API}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      throw new GscError("upstream", `Search Console unreachable: ${(e as Error).message}`);
    }
    if (!res.ok) throw await classify(res);
    return res.json();
  }

  /** Properties the account can read. Unverified ones are dropped. */
  async listSites(): Promise<GscSite[]> {
    const json = (await this.call("/sites")) as { siteEntry?: GscSite[] };
    return (json.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser");
  }

  /** One page of rows. */
  async query(siteUrl: string, input: SearchAnalyticsInput): Promise<GscRow[]> {
    const json = (await this.call(`/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      method: "POST",
      body: JSON.stringify(buildSearchAnalyticsRequest(input)),
    })) as { rows?: GscRow[] };
    return json.rows ?? [];
  }

  /** Every row up to `max`, paging with startRow. */
  async queryAll(siteUrl: string, input: Omit<SearchAnalyticsInput, "rowLimit" | "startRow">, max = GSC_MAX_ROW_LIMIT): Promise<{ rows: GscRow[]; truncated: boolean }> {
    const rows: GscRow[] = [];
    const pageSize = Math.min(GSC_MAX_ROW_LIMIT, max);
    for (let startRow = 0; startRow < max; startRow += pageSize) {
      const page = await this.query(siteUrl, { ...input, rowLimit: Math.min(pageSize, max - startRow), startRow });
      rows.push(...page);
      if (page.length < pageSize) return { rows, truncated: false };
    }
    return { rows, truncated: true };
  }
}

/** Which of a user's properties matches a brand website, best first. */
export function rankSitesForWebsite(sites: GscSite[], website: string | null): GscSite[] {
  let host = "";
  try {
    host = website ? new URL(website.includes("://") ? website : `https://${website}`).hostname.replace(/^www\./, "") : "";
  } catch {
    host = "";
  }
  const score = (s: GscSite): number => {
    if (!host) return 0;
    if (s.siteUrl === `sc-domain:${host}`) return 3;
    try {
      const h = new URL(s.siteUrl).hostname.replace(/^www\./, "");
      if (h === host) return 2;
    } catch {
      /* sc-domain or other */
    }
    return s.siteUrl.includes(host) ? 1 : 0;
  };
  return [...sites].sort((a, b) => score(b) - score(a) || a.siteUrl.localeCompare(b.siteUrl));
}
