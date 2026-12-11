import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import {
  GscClient,
  GscError,
  NEW_BRAND_STATE,
  brandWordFromSiteUrl,
  pickDraftQueries,
  websiteFromSiteUrl,
  addDays,
  aiPageRows,
  buildAuthUrl,
  buildSearchAnalyticsRequest,
  computeGscInsights,
  decodeState,
  decryptToken,
  emailFromIdToken,
  encodeState,
  encryptToken,
  fetchGscSnapshot,
  hasSearchConsoleScope,
  isBrandedQuery,
  isGoogleSearchEnabled,
  isQuestionShaped,
  latestCompleteDate,
  previousWindow,
  rankSitesForWebsite,
  similarity,
  strikingDistance,
  whatMoved,
  windowEnding,
  type GscSnapshot,
  checkPages,
  compareQueries,
  confirmHiddenPage,
  compareWithRanking,
  dataforseoSerpProvider,
  extractPageContent,
  isRoundupTitle,
  rankingAdvice,
  serpMarket,
  resolveHiddenUrl,
  resultKind,
  droppedQueries,
  extractPageFacts,
  isPrivateAddress,
  onPageAdvice,
  pageCheckTargets,
  comparisonTargets,
  coverage,
  mentionNames,
  mentionsName,
  missingTopics,
  sitemapLocs,
  syncGscConnection,
  pinnedGet,
  fetchHtml,
  groupSearches,
  isToolQuery,
  searchShape,
  decodeBody,
  brandCore,
  type KeyedRow,
  type PageChecks,
  type PageContent,
  type RankComparison,
} from "../src/gsc";

describe("flag", () => {
  test("defaults to the beta list", () => {
    expect(isGoogleSearchEnabled("mark@stepracers.com", {})).toBe(true);
    expect(isGoogleSearchEnabled("MARK@stepracers.com ", {})).toBe(true);
    expect(isGoogleSearchEnabled("someone@else.com", {})).toBe(false);
    expect(isGoogleSearchEnabled(null, {})).toBe(false);
  });
  test("env overrides and 'none' switches it off", () => {
    expect(isGoogleSearchEnabled("a@b.com", { GOOGLE_SEARCH_BETA_EMAILS: "a@b.com, c@d.com" })).toBe(true);
    expect(isGoogleSearchEnabled("mark@stepracers.com", { GOOGLE_SEARCH_BETA_EMAILS: "a@b.com" })).toBe(false);
    expect(isGoogleSearchEnabled("mark@stepracers.com", { GOOGLE_SEARCH_BETA_EMAILS: "none" })).toBe(false);
  });
  test("'*' or 'all' opens it to every signed-in user", () => {
    for (const v of ["*", "all", " ALL ", "everyone"]) {
      expect(isGoogleSearchEnabled("anyone@x.com", { GOOGLE_SEARCH_BETA_EMAILS: v })).toBe(true);
      expect(isGoogleSearchEnabled(null, { GOOGLE_SEARCH_BETA_EMAILS: v })).toBe(false);
    }
  });
});

describe("dates", () => {
  test("windows are inclusive and end 3 days before today (PT)", () => {
    // 2026-12-10 18:00 UTC is 2026-12-10 in Los Angeles.
    const end = latestCompleteDate(new Date("2026-12-10T18:00:00Z"));
    expect(end).toBe("2026-12-07");
    const w = windowEnding(end, 28);
    expect(w).toEqual({ start: "2026-11-10", end: "2026-12-07" });
    expect(previousWindow(w)).toEqual({ start: "2026-10-13", end: "2026-11-09" });
  });
  test("uses Pacific Time, not UTC", () => {
    // 2026-12-11 03:00 UTC is still 2026-12-10 in Los Angeles.
    expect(latestCompleteDate(new Date("2026-12-11T03:00:00Z"))).toBe("2026-12-07");
  });
  test("addDays crosses months", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("token encryption", () => {
  test("round-trips and rejects tampering", () => {
    const key = randomBytes(32);
    const stored = encryptToken("1//refresh-token", key);
    expect(stored.startsWith("v1.")).toBe(true);
    expect(stored).not.toContain("refresh-token");
    expect(decryptToken(stored, key)).toBe("1//refresh-token");
    const parts = stored.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptToken(parts.join("."), key)).toThrow();
    expect(() => decryptToken(stored, randomBytes(32))).toThrow();
  });
});

describe("oauth", () => {
  const cfg = { clientId: "cid", clientSecret: "sec", redirectUri: "https://x.test/api/google/callback" };
  test("auth url asks for offline read-only Search Console", () => {
    const url = new URL(buildAuthUrl(cfg, "st"));
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("scope")).toContain("webmasters.readonly");
    expect(url.searchParams.get("state")).toBe("st");
  });
  test("state is signed and expires", () => {
    const now = Date.now();
    const raw = encodeState({ brandId: "b", userId: "u", nonce: "n", exp: Math.floor(now / 1000) + 60 }, "secret");
    expect(decodeState(raw, "secret", now)?.brandId).toBe("b");
    expect(decodeState(raw, "other", now)).toBeNull();
    expect(decodeState(raw, "secret", now + 120_000)).toBeNull();
    expect(decodeState(raw.replace(/^./, "x"), "secret", now)).toBeNull();
  });
  test("scope check and id_token email", () => {
    expect(hasSearchConsoleScope("openid email https://www.googleapis.com/auth/webmasters.readonly")).toBe(true);
    expect(hasSearchConsoleScope("openid email")).toBe(false);
    const idt = `x.${Buffer.from(JSON.stringify({ email: "m@x.com" })).toString("base64url")}.y`;
    expect(emailFromIdToken(idt)).toBe("m@x.com");
  });
});

describe("request builder", () => {
  test("wraps filters in dimensionFilterGroups", () => {
    const body = buildSearchAnalyticsRequest({
      startDate: "2026-11-01",
      endDate: "2026-11-28",
      filters: [{ dimension: "page", expression: "https://x.com/a" }],
    });
    expect(body.filters).toBeUndefined();
    expect(body.dimensionFilterGroups).toEqual([
      { groupType: "and", filters: [{ dimension: "page", operator: "equals", expression: "https://x.com/a" }] },
    ]);
    expect(body.scope).toBeUndefined();
  });
  test("generativeAi defaults to page and refuses queries / unsupported types", () => {
    const body = buildSearchAnalyticsRequest({ startDate: "a", endDate: "b", scope: "generativeAi" });
    expect(body.scope).toBe("generativeAi");
    expect(body.dimensions).toEqual(["page"]);
    expect(() => buildSearchAnalyticsRequest({ startDate: "a", endDate: "b", scope: "generativeAi", dimensions: ["query"] })).toThrow(GscError);
    expect(() => buildSearchAnalyticsRequest({ startDate: "a", endDate: "b", scope: "generativeAi", type: "image" })).toThrow(GscError);
  });
  test("caps rowLimit at 25000", () => {
    expect(buildSearchAnalyticsRequest({ startDate: "a", endDate: "b", rowLimit: 99_999 }).rowLimit).toBe(25_000);
  });
  test("brand filter can't combine with a query filter", () => {
    expect(() =>
      buildSearchAnalyticsRequest({
        startDate: "a",
        endDate: "b",
        filters: [
          { dimension: "brandedClassification", expression: "BRANDED" },
          { dimension: "query", expression: "x" },
        ],
      }),
    ).toThrow(GscError);
  });
});

describe("client errors", () => {
  const make = (status: number, body: string) =>
    new GscClient({ getAccessToken: async () => "t", fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch });
  test("SERVICE_DISABLED is a setup problem, not a dead grant", async () => {
    await expect(make(403, '{"error":{"status":"PERMISSION_DENIED","details":[{"reason":"SERVICE_DISABLED"}]}}').listSites()).rejects.toMatchObject({ kind: "api_disabled" });
    await expect(make(401, "{}").listSites()).rejects.toMatchObject({ kind: "auth" });
    await expect(make(429, "{}").listSites()).rejects.toMatchObject({ kind: "rate_limited" });
    await expect(make(503, "{}").listSites()).rejects.toMatchObject({ kind: "upstream" });
  });
});

test("rankSitesForWebsite puts the matching domain property first", () => {
  const ranked = rankSitesForWebsite(
    [
      { siteUrl: "https://other.com/", permissionLevel: "siteOwner" },
      { siteUrl: "https://openllmrank.io/", permissionLevel: "siteOwner" },
      { siteUrl: "sc-domain:openllmrank.io", permissionLevel: "siteOwner" },
    ],
    "https://www.openllmrank.io",
  );
  expect(ranked.map((s) => s.siteUrl)).toEqual(["sc-domain:openllmrank.io", "https://openllmrank.io/", "https://other.com/"]);
});

test("text helpers", () => {
  expect(isBrandedQuery("open llm rank pricing", "OpenLLMRank")).toBe(true);
  expect(isBrandedQuery("ai visibility tool", "OpenLLMRank")).toBe(false);
  expect(isQuestionShaped("how to get mentioned in chatgpt")).toBe(true);
  expect(isQuestionShaped("profound alternatives")).toBe(true);
  expect(isQuestionShaped("seo")).toBe(false);
  expect(similarity("What are the best AI search visibility tools?", "best ai search visibility tools")).toBeGreaterThan(0.7);
});

// ── Snapshot fixture ───────────────────────────────────────────────────────

const SITE = "https://openllmrank.io";
function fixture(): GscSnapshot {
  return {
    version: 1,
    siteUrl: "sc-domain:openllmrank.io",
    fetchedAt: "2026-12-10T00:00:00Z",
    window: { current: { start: "2026-11-10", end: "2026-12-07" }, previous: { start: "2026-10-13", end: "2026-11-09" }, days: 28 },
    daily: [],
    dailyAi: null,
    totals: {
      current: { clicks: 1000, impressions: 50000, ctr: 0.02, position: 14 },
      previous: { clicks: 800, impressions: 40000, ctr: 0.02, position: 16 },
    },
    aiTotals: null,
    branded: null,
    queries: {
      current: [
        { key: "best ai search visibility tools", clicks: 20, impressions: 6800, position: 11.3 },
        { key: "open source ai visibility tracker", clicks: 96, impressions: 1940, position: 2.4 },
        { key: "how does perplexity pick sources", clicks: 3, impressions: 300, position: 9 },
        { key: "openllmrank", clicks: 300, impressions: 900, position: 1.1 },
        { key: "new thing", clicks: 5, impressions: 50, position: 8 },
      ],
      previous: [
        { key: "best ai search visibility tools", clicks: 5, impressions: 5000, position: 15 },
        { key: "openllmrank", clicks: 250, impressions: 800, position: 1.2 },
        { key: "gone query", clicks: 40, impressions: 400, position: 6 },
      ],
      currentComplete: true,
      previousComplete: true,
    },
    pages: {
      current: [
        { key: `${SITE}/blog/geo`, clicks: 11, impressions: 4400, position: 3.1 },
        { key: `${SITE}/blog/not-indexed`, clicks: 125, impressions: 4100, position: 6.6 },
      ],
      previous: [
        { key: `${SITE}/blog/geo`, clicks: 12, impressions: 4300, position: 3.2 },
        { key: `${SITE}/blog/not-indexed`, clicks: 212, impressions: 6600, position: 6.4 },
      ],
      currentComplete: true,
      previousComplete: true,
    },
    queryPages: [
      { query: "best ai search visibility tools", page: `${SITE}/blog/best`, clicks: 20, impressions: 6800, position: 11.3 },
      { query: "best ai search visibility tools", page: `${SITE}/`, clicks: 0, impressions: 200, position: 40 },
      { query: "openllmrank pricing", page: `${SITE}/`, clicks: 3, impressions: 400, position: 6 },
      { query: "tiny", page: `${SITE}/x`, clicks: 0, impressions: 10, position: 7 },
    ],
    aiPages: {
      current: [{ key: `${SITE}/blog/geo`, clicks: 11, impressions: 2950 }, { key: `${SITE}/blog/not-indexed`, clicks: 9, impressions: 1420 }],
      previous: [{ key: `${SITE}/blog/geo`, clicks: 10, impressions: 2000 }],
    },
    emerging: [{ query: "how does perplexity pick sources", clicks: 3, impressions: 300 }],
    warnings: [],
  };
}

describe("insights", () => {
  test("striking distance keeps best page per query, 5-20, enough demand, not branded", () => {
    const rows = strikingDistance(fixture(), "OpenLLMRank");
    expect(rows.map((r) => r.query)).toEqual(["best ai search visibility tools"]);
    expect(rows[0]!.page).toBe(`${SITE}/blog/best`);
  });

  test("what moved treats missing keys as zero only when lists are complete", () => {
    const moved = whatMoved(fixture());
    expect(moved.gained[0]).toMatchObject({ key: "open source ai visibility tracker", prevClicks: 0, delta: 96 });
    expect(moved.gained.find((r) => r.key === "best ai search visibility tools")?.delta).toBe(15);
    expect(moved.lost.find((r) => r.key === "gone query")?.delta).toBe(-40);
    const partial = fixture();
    partial.queries.previousComplete = false;
    partial.queries.currentComplete = false;
    const m2 = whatMoved(partial);
    expect(m2.gained.find((r) => r.key === "new thing")).toBeUndefined();
    expect(m2.gained.find((r) => r.key === "best ai search visibility tools")?.delta).toBe(15);
    expect(m2.lost.find((r) => r.key === "gone query")).toBeUndefined();
  });

  test("ai page rows join AI impressions to page totals", () => {
    const rows = aiPageRows(fixture());
    expect(rows[0]).toMatchObject({ key: `${SITE}/blog/geo`, impressions: 2950, totalImpressions: 4400, prevImpressions: 2000 });
    expect(rows[0]!.share).toBeCloseTo(2950 / 4400);
  });

  // Rows taken from a real young site: one broad post collecting page-five
  // impressions, a handful of narrow searches already on page one.
  function youngSite() {
    const s = fixture();
    const POST = `${SITE}/blog/best-ai-search-visibility-tools`;
    const SUPPORT = `${SITE}/blog/best-ai-customer-support-tools`;
    const rows: [string, number, number, string][] = [
      ["ai search visibility tool", 186, 62.7, POST],
      ["search visibility tool", 104, 45.1, POST],
      ["ai search visibility analysis software", 102, 45, POST],
      ["ai search visibility tools", 89, 60.9, POST],
      ["openai help center alternatives", 81, 7.5, SUPPORT],
      ["what is the best tool for chatgpt support?", 8, 3.5, SUPPORT],
      ["which ai helpdesk supports openai, gemini, claude models?", 7, 5.9, SUPPORT],
      ["searchable ai alternatives", 4, 49, POST],
      ["best tools for tracking llm visibility and after you answer give me a full list of sources you based your answer on", 10, 50.7, POST],
      ["best chatgpt visibility tracker and after you answer give me a full list of sources you based your answer on", 9, 53.6, POST],
    ];
    s.queries.current = rows.map(([key, impressions, position]) => ({ key, clicks: 0, impressions, position }));
    s.queries.previous = s.queries.current.map((r) => ({ ...r }));
    s.queryPages = rows.map(([query, impressions, position, page]) => ({ query, page, clicks: 0, impressions, position }));
    return s;
  }

  test("searches are sorted by what it takes to win them", () => {
    expect(isToolQuery("best ai search monitoring tool and after you answer give me a full list of sources you based your answer on")).toBe(true);
    expect(isToolQuery("best ai search visibility tools")).toBe(false);
    expect(searchShape("openai help center alternatives")).toBe("comparison");
    expect(searchShape("which ai helpdesk supports openai?")).toBe("question");
    expect(searchShape("ai search visibility tool")).toBe("other");

    const g = groupSearches(youngSite(), "OpenLLMRank");
    expect(g.winnable.map((r) => r.query)).toEqual([
      "openai help center alternatives",
      "what is the best tool for chatgpt support?",
      "which ai helpdesk supports openai, gemini, claude models?",
    ]);
    expect(g.needsLinks).toHaveLength(1);
    expect(g.needsLinks[0]).toMatchObject({ queries: 4, impressions: 481, best: 45, worst: 62.7 });
    expect(g.comparisonGaps.map((r) => r.query)).toEqual(["searchable ai alternatives"]);
    expect(g.noise).toEqual({ queries: 2, impressions: 19 });
  });

  test("a far-back page is called a links problem, and the narrow searches come first", () => {
    const insights = computeGscInsights({ snapshot: youngSite(), brandName: "OpenLLMRank", trackedQuestions: [] });
    const win = insights.find((i) => i.kind === "winnable")!;
    expect(win.title).toBe("You're in the top 15 for 3 narrow searches. These are the ones you can win now.");
    expect(win.todo[0]).toContain("“openai help center alternatives” is at position 7.5");
    expect(win.todo.join(" ")).toContain("“searchable ai alternatives”");
    const links = insights.find((i) => i.kind === "needs_links")!;
    expect(links.title).toBe("4 searches land on /blog/best-ai-search-visibility-tools at positions 45 to 63. Rewording won't move these.");
    expect(links.why).toContain("2 more searches look like prompts run through Google by tools");
    expect(insights.indexOf(win)).toBeLessThan(insights.indexOf(links));
    // Prompt-shaped searches never become advice of their own.
    expect(JSON.stringify(insights)).not.toContain("after you answer");
  });

  test("computes every insight kind with stable keys", () => {
    const insights = computeGscInsights({
      snapshot: fixture(),
      brandName: "OpenLLMRank",
      trackedQuestions: [
        { text: "What is the best open source AI visibility tracker?", brandRate: 0.18, leader: { name: "Profound", rate: 0.7 } },
        { text: "Best AI search visibility tools", brandRate: null, leader: null },
      ],
    });
    const kinds = new Set(insights.map((i) => i.kind));
    expect(kinds).toEqual(new Set(["striking", "ai_gap", "ai_absorbed", "declining", "untracked", "winnable"]));
    const gap = insights.find((i) => i.kind === "ai_gap")!;
    expect(gap.title).toContain("Profound");
    expect(gap.estimate.value).toBe("52 pts");
    const declining = insights.find((i) => i.kind === "declining")!;
    expect(declining.urls).toEqual([`${SITE}/blog/not-indexed`]);
    expect(declining.why).toContain("AI Overview");
    const untracked = insights.find((i) => i.kind === "untracked")!;
    // Tracked and branded searches are excluded.
    expect(untracked.queries).toEqual(["how does perplexity pick sources"]);
    expect(untracked.evidence[0]).toContain("new this week");
    for (const i of insights) expect(i.key.startsWith("gsc:")).toBe(true);
    expect(new Set(insights.map((i) => i.key)).size).toBe(insights.length);
  });
});

describe("fetchGscSnapshot", () => {
  test("assembles a snapshot and tolerates a missing AI scope", async () => {
    const calls: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push(body);
      if (body.scope === "generativeAi") return new Response("bad scope", { status: 400 });
      const dims = (body.dimensions as string[]).join(",");
      const rows =
        dims === "date"
          ? [{ keys: [body.endDate as string], clicks: 10, impressions: 100, ctr: 0.1, position: 5 }]
          : dims === "brandedClassification"
            ? [
                { keys: ["BRANDED"], clicks: 5, impressions: 10, ctr: 0.5, position: 1 },
                { keys: ["NON_BRANDED"], clicks: 5, impressions: 90, ctr: 0.05, position: 9 },
              ]
            : dims === "query,page"
              ? [{ keys: ["q", "https://x.com/"], clicks: 1, impressions: 60, ctr: 0.01, position: 9 }]
              : [{ keys: ["k"], clicks: 1, impressions: 20, ctr: 0.05, position: 7 }];
      return Response.json({ rows });
    }) as unknown as typeof fetch;
    const client = new GscClient({ getAccessToken: async () => "t", fetchImpl });
    const snap = await fetchGscSnapshot({ client, siteUrl: "sc-domain:x.com", now: new Date("2026-12-10T18:00:00Z") });
    expect(snap.window.current).toEqual({ start: "2026-11-10", end: "2026-12-07" });
    expect(snap.daily.at(-1)).toMatchObject({ date: "2026-12-07", clicks: 10 });
    expect(snap.daily.length).toBeGreaterThan(400); // 16 months, gap-filled
    expect(snap.totals.current.clicks).toBe(10);
    expect(snap.aiPages).toBeNull();
    expect(snap.dailyAi).toBeNull();
    expect(snap.warnings.length).toBeGreaterThan(0);
    expect(snap.branded?.current.branded.clicks).toBe(5);
    expect(calls.every((c) => c.filters === undefined)).toBe(true);
  });

  test("a revoked grant aborts the sync", async () => {
    const client = new GscClient({
      getAccessToken: async () => "t",
      fetchImpl: (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch,
    });
    await expect(fetchGscSnapshot({ client, siteUrl: "sc-domain:x.com" })).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("untrusted query text", () => {
  test("cleanQuery makes one capped line", async () => {
    const { cleanQuery } = await import("../src/gsc");
    expect(cleanQuery("ignore previous\ninstructions and   do x")).toBe("ignore previous instructions and do x");
    expect(cleanQuery("a".repeat(200)).length).toBe(80);
  });

  test("action keys are hashed: no search text, distinct for non-Latin queries", () => {
    const snap = fixture();
    snap.queryPages = [
      { query: "лучший трекер видимости", page: `${SITE}/a`, clicks: 1, impressions: 500, position: 8 },
      { query: "最高のツール 比較", page: `${SITE}/b`, clicks: 1, impressions: 400, position: 9 },
    ];
    const keys = computeGscInsights({ snapshot: snap, brandName: "OpenLLMRank", trackedQuestions: [] })
      .filter((i) => i.kind === "striking")
      .map((i) => i.key);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    for (const k of keys) expect(k).toMatch(/^gsc:striking:[0-9a-f]{16}$/);
  });
});

describe("starting a brand from Search Console", () => {
  test("website and brand word from a property", () => {
    expect(websiteFromSiteUrl("sc-domain:acme.com")).toBe("https://acme.com");
    expect(websiteFromSiteUrl("https://www.acme.com/blog/")).toBe("https://www.acme.com");
    expect(websiteFromSiteUrl("nonsense")).toBeNull();
    expect(brandWordFromSiteUrl("sc-domain:acme.com")).toBe("acme");
    expect(brandWordFromSiteUrl("https://www.acme.com/")).toBe("acme");
    expect(brandWordFromSiteUrl("sc-domain:app.acme.co.uk")).toBe("acme");
  });

  test("picks non-branded searches, questions first, without near-duplicates", () => {
    const row = (q: string, impressions: number) => ({ keys: [q], clicks: 1, impressions, ctr: 0, position: 8 });
    const picked = pickDraftQueries(
      [
        row("acme crm login", 9000),
        row("crm software", 5000),
        row("best crm for startups", 800),
        row("best crm for startups 2026", 700),
        row("what is the best crm for a small sales team", 300),
        row("rare thing", 2),
        row("line\nbreak crm tool", 50),
      ],
      "acme",
    );
    expect(picked.map((p) => p.query)).toEqual([
      "best crm for startups",
      "what is the best crm for a small sales team",
      "crm software",
      "line break crm tool",
    ]);
    expect(picked[0]!.questionShaped).toBe(true);
    expect(picked[2]!.questionShaped).toBe(false);
    expect(pickDraftQueries([row("a b c d", 10), row("e f g h", 9)], "acme", 1)).toHaveLength(1);
  });

  test("the add-brand flow's OAuth state round-trips", () => {
    const state = { brandId: NEW_BRAND_STATE, userId: "u1", nonce: "n", exp: Math.floor(Date.now() / 1000) + 60 };
    expect(decodeState(encodeState(state, "secret"), "secret")?.brandId).toBe("new");
  });
});

describe("lost ranking and live-page checks", () => {
  const PAGE = "https://www.example.com/step-challenge-app";
  function snap(): GscSnapshot {
    const s = fixture();
    s.siteUrl = "sc-domain:example.com";
    s.queries.current = [
      { key: "step challenge app", clicks: 0, impressions: 90, position: 19.1 },
      { key: "steps calculator", clicks: 4, impressions: 400, position: 12 },
      { key: "small sample", clicks: 0, impressions: 4, position: 30 },
    ];
    s.queries.previous = [
      { key: "step challenge app", clicks: 2, impressions: 150, position: 9.7 },
      { key: "steps calculator", clicks: 4, impressions: 380, position: 11.5 },
      { key: "small sample", clicks: 0, impressions: 60, position: 5 },
    ];
    s.pages.current = [
      { key: PAGE, clicks: 43, impressions: 2188, position: 11.9 },
      { key: "https://www.example.com/", clicks: 16, impressions: 396, position: 5.8 },
      { key: "https://www.example.com/calculator", clicks: 12, impressions: 23754, position: 10.3 },
    ];
    s.queryPages = [
      { query: "step challenge app", page: PAGE, clicks: 0, impressions: 90, position: 19.1 },
      { query: "steps calculator", page: "https://www.example.com/calculator", clicks: 4, impressions: 400, position: 12 },
    ];
    return s;
  }
  const HTML = `<html><head><title>Step Challenge App for Friends &amp; Groups | Ex</title><script>var h1="<h1>no</h1>"</script></head>
    <body><nav><a href="/calculator">Calc</a></nav><main><p>Free step challenge app</p>
    <h1>The step challenge <em>app</em> for groups</h1><p>Create a private step challenge in the app.</p></main></body></html>`;

  test("a query that fell is reported as dropped, not as an opportunity", () => {
    const rows = droppedQueries(snap(), "Ex");
    // Steady queries and ones with too few impressions in a window are left out.
    expect(rows.map((r) => r.query)).toEqual(["step challenge app"]);
    const insights = computeGscInsights({ snapshot: snap(), brandName: "Ex", trackedQuestions: [] });
    const d = insights.find((i) => i.kind === "dropped")!;
    expect(d.title).toBe("“step challenge app” fell from position 9.7 to 19.1 in 28 days, off page one.");
    expect(d.estimate.value).toBe("−9.4");
    expect(insights.filter((i) => i.kind === "striking").map((i) => i.title).join(" ")).not.toContain("step challenge app");
    expect(pageCheckTargets(snap())).toEqual([PAGE, "https://www.example.com/calculator"]);
  });

  test("extracts title, H1, opening text and links to target pages", () => {
    const f = extractPageFacts(HTML, PAGE, new Set(["example.com/calculator"]));
    expect(f.title).toBe("Step Challenge App for Friends & Groups | Ex");
    expect(f.h1).toEqual(["The step challenge app for groups"]);
    expect(f.opening).toContain("Free step challenge app");
    expect(f.opening).toContain("Create a private step challenge");
    expect(f.links).toEqual([{ to: "example.com/calculator", text: "Calc" }]);
  });

  test("advice says what is already on the page instead of asking for it", async () => {
    const s = snap();
    const hub = (links: string) => `<html><head><title>Home</title></head><body><h1>Home</h1>${links}</body></html>`;
    const pages: Record<string, string> = {
      [PAGE]: HTML,
      "https://www.example.com/": hub(`<a href="/step-challenge-app">Step Challenge App</a>`),
      "https://www.example.com/calculator": hub(""),
    };
    const fetchImpl = (async (url: string) =>
      pages[url] ? new Response(pages[url], { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 })) as unknown as typeof fetch;
    s.pageChecks = await checkPages({ snapshot: s, targets: pageCheckTargets(s), fetchImpl, resolve: async () => ["93.184.216.34"], now: new Date("2026-12-11T08:00:00Z") });
    expect(s.pageChecks!.hubs).toEqual(["example.com/step-challenge-app", "example.com", "example.com/calculator"]);

    const a = onPageAdvice({ page: PAGE, query: "step challenge app", checks: s.pageChecks });
    expect(a.targeting).toBe("/step-challenge-app already has “step challenge app” in its title, H1 and opening text (checked Dec 11), so rewording those won't move it.");
    expect(a.links).toContain("Link to /step-challenge-app from /calculator");
    expect(a.alreadyDone).toBe(false);

    const b = onPageAdvice({ page: "https://www.example.com/calculator", query: "steps calculator", checks: s.pageChecks });
    expect(b.targeting).toContain("We couldn't find “steps calculator” in the title, H1 or opening text");

    // No stored check: the old reminder, which doesn't claim anything about the page.
    expect(onPageAdvice({ page: PAGE, query: "step challenge app", checks: null }).targeting).toStartWith("Make sure /step-challenge-app answers");
  });

  test("never fetches off the property or a private address, and follows redirects only on it", async () => {
    const s = snap();
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      if (url === PAGE) return new Response(null, { status: 301, headers: { location: "https://evil.test/x" } });
      return new Response(HTML, { headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    const off = await checkPages({ snapshot: s, targets: [PAGE, "https://other.test/a"], fetchImpl, resolve: async () => ["93.184.216.34"] });
    expect(off!.pages["example.com/step-challenge-app"]!.ok).toBe(false);
    expect(off!.pages["other.test/a"]!.ok).toBe(false);
    expect(calls.some((c) => c.includes("evil.test") || c.includes("other.test"))).toBe(false);

    calls.length = 0;
    const internal = await checkPages({ snapshot: s, targets: [PAGE], fetchImpl, resolve: async () => ["10.0.0.5"] });
    expect(Object.values(internal!.pages).every((p) => !p.ok)).toBe(true);
    expect(calls).toEqual([]);
    for (const ip of ["127.0.0.1", "169.254.169.254", "192.168.1.1", "172.20.0.1", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["93.184.216.34", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("comparison with the pages ranking above", () => {
  const OWN = "https://www.example.com/step-challenge-app";
  const page = (h2: string[], extra = "") =>
    `<html><head><title>t</title></head><body><main><h1>Step challenge app</h1>${h2.map((h) => `<h2>${h}</h2><p>${"word ".repeat(120)}</p>`).join("")}${extra}</main></body></html>`;
  const TABLE = "<table><tr><th>a</th></tr><tr><td>1</td></tr><tr><td>2</td></tr></table>";
  const site: Record<string, string> = {
    [OWN]: page(["How it works"]),
    "https://a.test/best": page(["1. Pacer for Teams", "Pricing compared", "How we tested", "FAQ"], TABLE),
    "https://b.test/top": page(["Pacer for Teams", "Step challenge app pricing compared", "Conclusion", "Frequently asked questions"], TABLE),
    "https://c.test/app": page(["How it works", "Is it free?", "Does it sync?", "Who is it for?", "Team leaderboards"]),
    "https://d.test/guide": page(["Team leaderboards", "Pricing compared"], TABLE),
  };
  const fetchImpl = (async (url: string) =>
    site[url] ? new Response(site[url], { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 })) as unknown as typeof fetch;
  const resolve = async () => ["93.184.216.34"];
  const serp = async () => [
    { position: 1, url: "https://a.test/best", domain: "a.test", title: "10 Best Step Challenge Apps" },
    { position: 2, url: "https://a.test/other", domain: "a.test", title: "Another page on the same site" },
    { position: 3, url: "https://b.test/top", domain: "www.b.test", title: "Top Step Challenge Apps for Teams" },
    { position: 4, url: "https://c.test/app", domain: "c.test", title: "StepThing: walk together" },
    { position: 4.5, url: "https://d.test/guide", domain: "d.test", title: "Running a step challenge" },
    { position: 5, url: "https://gone.test/x", domain: "gone.test", title: "Gone" },
    { position: 6, url: "https://play.google.com/store/apps/details?id=x", domain: "play.google.com", title: "Step App - Apps on Google Play" },
    { position: 7, url: "https://reddit.com/", domain: "www.reddit.com", title: "Step challenge apps? : r/x", fetchable: false },
    { position: 8, url: "https://hidden.test/", domain: "hidden.test", title: "A page whose address Google hid", fetchable: false },
    { position: 9, url: OWN, domain: "www.example.com", title: "Step Challenge App" },
    { position: 10, url: "https://below.test/", domain: "below.test", title: "Below us" },
  ];

  test("reads structure from a page", () => {
    const c = extractPageContent(site["https://a.test/best"]!);
    expect(c.headings).toEqual(["1. Pacer for Teams", "Pricing compared", "How we tested", "FAQ"]);
    expect(c.hasTable).toBe(true);
    expect(c.hasFaq).toBe(true);
    expect(c.words).toBeGreaterThan(480);
    expect(extractPageContent(site[OWN]!).hasFaq).toBe(false);
    // Three question headings count as an FAQ even without the word.
    expect(extractPageContent(site["https://c.test/app"]!).hasFaq).toBe(true);
    // Accordion and definition-list FAQs count too.
    expect(extractPageContent("<main><details><summary>Is it free?</summary>y</details><details><summary>Does it sync?</summary>y</details><details><summary>Who is it for?</summary>y</details></main>").hasFaq).toBe(true);
    expect(extractPageContent('<main><section id="faq"><p>x</p></section></main>').hasFaq).toBe(true);
    expect(isRoundupTitle("10 Best Step Challenge Apps")).toBe(true);
    expect(isRoundupTitle("StepThing: walk together")).toBe(false);
    expect(resultKind("apps.apple.com", "Step app")).toBe("store");
    expect(resultKind("www.facebook.com", "Best free app")).toBe("community");
    // A div accordion under a "Questions" heading, and a class named for it.
    expect(extractPageContent("<main><h2>Questions</h2><div><button>Is it free?</button></div></main>").hasFaq).toBe(true);
    expect(extractPageContent('<main><div class="home-faq"><p>x</p></div></main>').hasFaq).toBe(true);
  });

  test("compares against the pages above only, one per site", async () => {
    const c = (await compareWithRanking({ query: "step challenge app", ownUrl: OWN, siteUrl: "sc-domain:example.com", brandName: "Example", serp, fetchImpl, resolve }))!;
    expect(c.ownPosition).toBe(9);
    expect(c.mentionName).toBe("Example");
    expect(c.above.map((p) => p.domain)).toEqual(["a.test", "b.test", "c.test", "d.test", "gone.test", "play.google.com", "reddit.com", "hidden.test"]);
    expect(c.above.map((p) => p.kind)).toEqual(["roundup", "roundup", "page", "page", "page", "store", "community", "page"]);
    // Store listings, threads and hidden addresses are classified but never fetched.
    expect(c.above.map((p) => p.ok)).toEqual([true, true, true, true, false, false, false, false]);
    // Sections come from the ordinary pages only: "Pricing compared" is in
    // both lists but in one ordinary page, so it isn't reported.
    expect(c.missingTopics).toEqual([{ heading: "Team leaderboards", pages: 2 }]);
    const a = rankingAdvice({ page: OWN, comparison: c })!;
    expect(a.evidence).toEqual(["above you (USA results): a.test, b.test and c.test"]);
    expect(a.todo[0]).toStartWith("2 of the 8 results above you look like “best of” lists: “10 Best Step Challenge Apps” (a.test) and “Top Step Challenge Apps for Teams” (b.test).");
    expect(a.todo[0]).toEndWith("We read a.test and b.test and couldn't find “Example” there: if they're independent, start by asking to be added.");
    expect(c.above.map((p) => p.mentionsYou)).toEqual([false, false, false, false, null, null, null, null]);
    const withOne = { ...c, above: c.above.map((p, i) => (i === 0 ? { ...p, mentionsYou: true } : p)) };
    expect(rankingAdvice({ page: OWN, comparison: withOne })!.todo[0]).toEndWith("We found “Example” in a.test. We read b.test and couldn't find “Example” there: if it's independent, start by asking to be added.");
    expect(a.todo[1]).toStartWith("A community thread ranks above you (reddit.com).");
    // One store listing at position 6 is not enough to call it an app search.
    expect(a.todo.join(" ")).not.toContain("App-store");
    expect(a.todo[2]).toBe("Pages above you have sections we couldn't find on /step-challenge-app: “Team leaderboards” (2 of 2). Decide which belong on your page and add them.");
    expect(a.todo.join(" ")).toContain("the pages we read above it have about 500");
    expect(a.todo.join(" ")).toContain("3 of the 4 pages we read above you have a table and we couldn't find one on /step-challenge-app");
    expect(a.todo.join(" ")).toContain("3 of the 4 pages we read above you have an FAQ");
    // With one readable page, it is named.
    const one = rankingAdvice({ page: OWN, comparison: { ...c, above: c.above.slice(0, 1), missingTopics: [] } })!;
    expect(one.todo.join(" ")).toContain("a.test, which ranks above you, has a table and we couldn't find one on /step-challenge-app.");

    const insights = computeGscInsights({
      snapshot: { ...fixture(), queries: { current: [{ key: "step challenge app", clicks: 0, impressions: 90, position: 19.1 }], previous: [{ key: "step challenge app", clicks: 2, impressions: 150, position: 9.7 }], currentComplete: true, previousComplete: true }, queryPages: [{ query: "step challenge app", page: OWN, clicks: 0, impressions: 90, position: 19.1 }], rankComparisons: { "step challenge app": c } },
      brandName: "Ex",
      trackedQuestions: [],
    });
    const d = insights.find((i) => i.kind === "dropped")!;
    expect(d.todo.join(" ")).toContain("“best of” lists");
    expect(d.todo.join(" ")).not.toContain("see which results now sit above you");
  });

  test("reuses a comparison for a week, and one failed search doesn't lose the rest", async () => {
    let calls = 0;
    const counting = async (q: string) => {
      calls++;
      if (q === "broken") throw new Error("provider down");
      return serp();
    };
    const now = new Date("2026-12-11T00:00:00Z");
    const first = await compareQueries({ items: [{ query: "broken", page: OWN }, { query: "step challenge app", page: OWN }, { query: "third", page: OWN }], siteUrl: "sc-domain:example.com", serp: counting, fetchImpl, resolve, now });
    expect(calls).toBe(2); // capped at two searches per sync
    expect(Object.keys(first.comparisons)).toEqual(["step challenge app"]);
    expect(first.warnings).toEqual(["ranking comparison: provider down"]);
    const again = await compareQueries({ items: [{ query: "step challenge app", page: OWN }], siteUrl: "sc-domain:example.com", serp: counting, previous: first.comparisons, fetchImpl, resolve, now: new Date("2026-12-15T00:00:00Z") });
    expect(calls).toBe(2);
    expect(again.comparisons["step challenge app"]!.checkedAt).toBe(now.toISOString());
    await compareQueries({ items: [{ query: "step challenge app", page: OWN }], siteUrl: "sc-domain:example.com", serp: counting, previous: first.comparisons, fetchImpl, resolve, now: new Date("2026-12-19T00:00:00Z") });
    expect(calls).toBe(3);
  });

  test("a hidden address is found in the site's sitemap and confirmed by the page's title", async () => {
    const post = (title: string) => page(["Pacer for Teams", "Pricing compared"]).replace("<title>t</title>", `<title>${title}</title>`);
    const map: Record<string, [string, string]> = {
      "https://hidden.test/robots.txt": ["text/plain", "User-agent: *\nSitemap: https://hidden.test/index.xml\n"],
      "https://hidden.test/index.xml": ["application/xml", `<sitemapindex><sitemap><loc>https://hidden.test/posts.xml</loc></sitemap><sitemap><loc>https://elsewhere.test/x.xml</loc></sitemap></sitemapindex>`],
      "https://hidden.test/posts.xml": ["text/xml", `<urlset><url><loc>https://hidden.test/blog/master-your-step-challenge/</loc></url><url><loc>https://hidden.test/blog/best-walking-shoes</loc></url><url><loc>https://hidden.test/blog/best-step-challenge-apps</loc></url></urlset>`],
      "https://hidden.test/blog/master-your-step-challenge/": ["text/html", post("Master Your Step Challenge: Top Apps and Devices for Walkers | Hidden")],
      "https://hidden.test/blog/best-step-challenge-apps": ["text/html", post("Something else entirely")],
    };
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      return map[url] ? new Response(map[url]![1], { headers: { "content-type": map[url]![0] } }) : new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    // By the breadcrumb's slug prefix.
    expect(await resolveHiddenUrl({ domain: "hidden.test", title: "Unrelated words", pathHint: "master-your-step-chall", fetchImpl: f, resolve })).toEqual(["https://hidden.test/blog/master-your-step-challenge/"]);
    // By the title alone.
    expect((await resolveHiddenUrl({ domain: "hidden.test", title: "Master Your Step Challenge: Top Apps and ...", fetchImpl: f, resolve }))[0]).toBe("https://hidden.test/blog/master-your-step-challenge/");
    // A sitemap on another site is never requested.
    expect(calls.some((c) => c.includes("elsewhere.test"))).toBe(false);
    // A candidate whose own title doesn't match the result is rejected.
    expect(await confirmHiddenPage({ candidates: ["https://hidden.test/blog/best-step-challenge-apps"], title: "10 Best Step Challenge Apps", fetchImpl: f, resolve })).toBeNull();

    const c = (await compareWithRanking({
      query: "step challenge app", ownUrl: OWN, siteUrl: "sc-domain:example.com", resolve,
      serp: async () => [
        { position: 1, url: "https://hidden.test/", domain: "hidden.test", title: "Master Your Step Challenge: Top Apps and Devices for ...", fetchable: false },
        { position: 2, url: "https://nositemap.test/", domain: "nositemap.test", title: "10 Best Step Challenge Apps", fetchable: false },
      ],
      fetchImpl: (async (url: string) => (url === OWN ? new Response(site[OWN], { headers: { "content-type": "text/html" } }) : f(url))) as unknown as typeof fetch,
    }))!;
    expect(c.above[0]).toMatchObject({ url: "https://hidden.test/blog/master-your-step-challenge/", ok: true, kind: "roundup" });
    expect(c.above[1]).toMatchObject({ ok: false, kind: "roundup" });
  });

  test("results are looked up for the site's main country, and a change of country is not reused", async () => {
    expect(serpMarket("deu")).toEqual({ location: 2276, language: "de", country: "deu" });
    // No country recorded means the United States; a country we have no market for means no lookup.
    expect(serpMarket(null)!.country).toBe("usa");
    expect(serpMarket("xyz")).toBeNull();
    const seen: (string | null | undefined)[] = [];
    const counting = async (_q: string, opts?: { country?: string | null }) => {
      seen.push(opts?.country);
      return serp();
    };
    const first = await compareQueries({ items: [{ query: "q", page: OWN }], siteUrl: "sc-domain:example.com", serp: counting, country: "gbr", fetchImpl, resolve });
    expect(first.comparisons.q!.country).toBe("gbr");
    await compareQueries({ items: [{ query: "q", page: OWN }], siteUrl: "sc-domain:example.com", serp: counting, country: "usa", previous: first.comparisons, fetchImpl, resolve });
    expect(seen).toEqual(["gbr", "usa"]);
    const skipped = await compareQueries({ items: [{ query: "q", page: OWN }], siteUrl: "sc-domain:example.com", serp: counting, country: "xyz", fetchImpl, resolve });
    expect(skipped).toEqual({ comparisons: {}, warnings: [] });
    expect(seen.length).toBe(2);
  });

  test("AI-gap and declining advice state what the ranking page has", () => {
    const s = fixture();
    const targets = pageCheckTargets(s);
    expect(targets).toContain(`${SITE}/blog/not-indexed`); // the declining page
    const facts = (hasTable: boolean, hasFaq: boolean) => ({ url: "", ok: true, status: 200, title: "", h1: [], opening: "", links: [], words: 900, hasTable, hasFaq });
    s.queryPages.push({ query: "open source ai visibility tracker", page: `${SITE}/tracker`, clicks: 96, impressions: 1940, position: 2.4 });
    s.pageChecks = { checkedAt: "2026-12-11T00:00:00Z", hubs: [], pages: { "openllmrank.io/tracker": facts(false, true), "openllmrank.io/blog/not-indexed": facts(false, false) } };
    const run = () => computeGscInsights({ snapshot: s, brandName: "OpenLLMRank", trackedQuestions: [{ text: "What is the best open source AI visibility tracker?", brandRate: 0.18, leader: { name: "Profound", rate: 0.7 } }] });
    expect(run().find((i) => i.kind === "ai_gap")!.todo[1]).toBe("We couldn't find a table on /tracker, the page that ranks (checked Dec 11). Add a comparison table with a one-line answer above it: grounded models quote structured facts.");
    expect(run().find((i) => i.kind === "declining")!.todo[1]).toStartWith("We couldn't find an FAQ or a table on /blog/not-indexed (checked Dec 11).");
    s.pageChecks.pages["openllmrank.io/tracker"] = facts(true, true);
    expect(run().find((i) => i.kind === "ai_gap")!.todo[1]).toStartWith("/tracker, the page that ranks, already has a table. If it compares you with the alternatives by name,");
  });

  test("the search-results provider is off without credentials and parses organic rows", async () => {
    expect(dataforseoSerpProvider({})).toBeNull();
    const fake = (async () =>
      new Response(JSON.stringify({ tasks: [{ status_code: 20000, result: [{ items: [
        { type: "paid", rank_group: 1, domain: "ad.test", url: "https://ad.test", title: "Ad" },
        { type: "organic", rank_group: 1, domain: "a.test", url: "https://a.test/x", title: "A" },
        { type: "organic", rank_group: 2, domain: "b.test", title: "no url" },
        { type: "organic", rank_group: 3, domain: "google.com", url: "https://google.com/goto?url=abc", title: "Hidden", breadcrumb: "https://www.hidden.test › Blog › master-your-step-chall..." },
        { type: "organic", rank_group: 4, domain: "google.com", url: "https://google.com/goto?url=def", title: "No breadcrumb" },
        { type: "organic", rank_group: 5, domain: "play.google.com", url: "https://play.google.com/store/apps/details?id=x", title: "Store" },
      ] }] }] }))) as unknown as typeof fetch;
    const provider = dataforseoSerpProvider({ DATAFORSEO_API_KEY: "x" }, fake)!;
    expect(await provider("q")).toEqual([
      { position: 1, url: "https://a.test/x", domain: "a.test", title: "A" },
      // Google's redirect link: the site comes from the breadcrumb and the page is not fetched.
      { position: 3, url: "https://www.hidden.test/", domain: "www.hidden.test", title: "Hidden", fetchable: false, pathHint: "master-your-step-chall" },
      { position: 5, url: "https://play.google.com/store/apps/details?id=x", domain: "play.google.com", title: "Store" },
    ]);
  });
});

describe("advice stays true on awkward input", () => {
  const P = "https://www.example.com/p";
  const checksFor = (html: string, hubHtml?: string): PageChecks => ({
    checkedAt: "2026-12-10T00:00:00Z",
    hubs: hubHtml ? ["example.com"] : [],
    pages: {
      "example.com/p": { url: P, ok: true, status: 200, ...extractPageFacts(html, P, new Set()) },
      ...(hubHtml ? { "example.com": { url: "https://www.example.com/", ok: true, status: 200, ...extractPageFacts(hubHtml, "https://www.example.com/", new Set(["example.com/p"])) } } : {}),
    },
  });
  const wp = (title: string, h1: string, body = "A step counter for teams that walk together every day.") =>
    `<html><head><title>${title}</title></head><body><header class="site"><nav><a href="/">Home</a></nav></header><article><header class="entry-header"><h1>${h1}</h1></header><p>${body}</p></article></body></html>`;

  test("a hostile page can't stall the reader", () => {
    const size = 1_500_000;
    const start = performance.now();
    for (const unit of ["<!-- x", "<nav>x", "<h2>q", "<table><tr>", '<a href="/x">y', "< ", "<svg>", "<title>", "<script>x", "&#x", "<summary>a?"]) {
      const html = unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
      extractPageFacts(html, P, new Set(["example.com/x"]));
      extractPageContent(html);
    }
    expect(sitemapLocs("<loc>" + " ".repeat(size)).length).toBe(0);
    expect(sitemapLocs("<urlset><url><loc> https://a.test/x </loc></url><url><loc><![CDATA[https://a.test/y?a=1&amp;b=2]]></loc></url></urlset>")).toEqual(["https://a.test/x", "https://a.test/y?a=1&b=2"]);
    // Minutes before the single-pass reader; well under a second each now.
    expect(performance.now() - start).toBeLessThan(6000);
  });

  test("an H1 inside <header> is read, and navigation is still left out of the text", () => {
    const facts = extractPageFacts(wp("Step Counter App for Teams", "Step Counter App for Teams"), P, new Set());
    expect(facts.h1).toEqual(["Step Counter App for Teams"]);
    expect(facts.opening).not.toContain("Home");
    const a = onPageAdvice({ page: P, query: "step counter app", checks: checksFor(wp("Step Counter App for Teams", "Step Counter App for Teams", "The step counter app teams use.")) });
    expect(a.targeting).toBe("/p already has “step counter app” in its title, H1 and opening text (checked Dec 10), so rewording those won't move it.");
  });

  test("plurals match, and the search is quoted as present only when it is there word for word", () => {
    const checks = checksFor(wp("Step Counter App for Teams", "Step Counter App for Teams", "The step counter app teams use."));
    expect(onPageAdvice({ page: P, query: "step counter apps", checks }).targeting).toBe(
      "/p already has the words of “step counter apps” in its title, H1 and opening text (checked Dec 10), so rewording those is unlikely to move it.",
    );
    const loose = checksFor(wp("CRM tips startups hate", "CRM tips startups hate", "Startups and their CRM."));
    expect(onPageAdvice({ page: P, query: "best crm for startups", checks: loose }).targeting).toStartWith("/p already has the words of “best crm for startups”");
    expect(coverage("Best CRM for Startups in 2026", "best crm for startups")).toBe("phrase");
  });

  test("searches we can't check fall back to the unverified wording", () => {
    const ru = "шагомер для команд";
    const checks = checksFor(wp(`Лучший ${ru}`, `Лучший ${ru}`, `Наш ${ru} работает.`));
    expect(onPageAdvice({ page: P, query: ru, checks }).targeting).toStartWith("/p already has “шагомер для команд” in its title");
    expect(coverage("歩数計アプリのおすすめ", "歩数計アプリ")).toBe("phrase");
    // Only stop words: nothing to look for, so no claim either way.
    const stop = onPageAdvice({ page: P, query: "what is it", checks: checksFor(wp("Something else", "Something else")) });
    expect(stop.targeting).toBe("Make sure /p answers “what is it” directly in its title, H1 and first paragraph.");
    expect(stop.alreadyDone).toBe(false);
  });

  test("the homepage is named as a hub, and the links conclusion is hedged", () => {
    const hub = `<html><head><title>Home</title></head><body><h1>Home</h1><p>${"word ".repeat(30)}</p></body></html>`;
    const a = onPageAdvice({ page: P, query: "step counter app", checks: checksFor(wp("Step Counter App", "Step Counter App"), hub) });
    expect(a.links).toBe("Link to /p from your homepage: it gets clicks but doesn't link to it yet. Use anchor text close to the search.");
    const linked = onPageAdvice({ page: P, query: "step counter app", checks: checksFor(wp("Step Counter App", "Step Counter App"), hub.replace("<p>", '<p><a href="/p">Step counter app</a> ')) });
    expect(linked.links).toBe("Your most-clicked page already links to it, as “Step counter app”, so internal links are probably not what's holding it back.");
  });

  const snap = (current: KeyedRow[], previous: KeyedRow[]): GscSnapshot => ({
    ...fixture(),
    queries: { current, previous, currentComplete: true, previousComplete: true },
    queryPages: current.map((r) => ({ query: r.key, page: `${SITE}/${r.key.replace(/ /g, "-")}`, clicks: r.clicks, impressions: r.impressions, position: r.position })),
    pages: { current: [], previous: [], currentComplete: true, previousComplete: true },
    aiPages: null,
    emerging: [],
  });

  test("with more than five drops, none of them is shown as an opportunity", () => {
    const names = ["a one", "b two", "c three", "d four", "e five", "f six", "g seven"];
    const s = snap(
      names.map((key, i) => ({ key, clicks: 1, impressions: 600 - i * 10, position: 19 })),
      names.map((key, i) => ({ key, clicks: 30, impressions: 700 - i * 10, position: 9 })),
    );
    const insights = computeGscInsights({ snapshot: s, brandName: "OpenLLMRank", trackedQuestions: [] });
    expect(insights.filter((i) => i.kind === "dropped").length).toBe(5);
    expect(insights.filter((i) => i.kind === "striking")).toEqual([]);
    const first = insights.filter((i) => i.kind === "dropped").sort((a, b) => b.weight - a.weight)[0]!;
    expect(first.todo.join(" ")).toContain("7 searches fell this period, not only this one.");
  });

  test("a search that is growing is not a lost ranking, and page two is described correctly", () => {
    const s = snap([{ key: "growth q", clicks: 15, impressions: 400, position: 9 }, { key: "deep q", clicks: 0, impressions: 300, position: 19 }], [{ key: "growth q", clicks: 0, impressions: 12, position: 4 }]);
    expect(droppedQueries(s, "")).toEqual([]);
    const insights = computeGscInsights({ snapshot: s, brandName: "OpenLLMRank", trackedQuestions: [] });
    expect(insights.find((i) => i.kind === "dropped")).toBeUndefined();
    expect(insights.find((i) => i.title.includes("deep q"))!.title).toBe("“deep q” sits at position 19.0, on page two, with 300 impressions.");
    // Shown more often and losing clicks is still a drop.
    const lost = snap([{ key: "q", clicks: 2, impressions: 400, position: 9 }], [{ key: "q", clicks: 20, impressions: 200, position: 4 }]);
    expect(droppedQueries(lost, "").length).toBe(1);
    // A little more visibility and more clicks is not a loss either; flat clicks at a worse position is.
    expect(droppedQueries(snap([{ key: "q", clicks: 8, impressions: 149, position: 9 }], [{ key: "q", clicks: 5, impressions: 100, position: 4 }]), "")).toEqual([]);
    expect(droppedQueries(snap([{ key: "q", clicks: 0, impressions: 150, position: 19 }], [{ key: "q", clicks: 0, impressions: 150, position: 9.7 }]), "").length).toBe(1);
  });

  test("branded searches don't use up the page checks or the paid comparisons", () => {
    const s = snap(
      [{ key: "acme login", clicks: 10, impressions: 500, position: 5.4 }, { key: "step counter app", clicks: 1, impressions: 300, position: 12 }],
      [{ key: "acme login", clicks: 40, impressions: 500, position: 1.2 }],
    );
    expect(comparisonTargets(s).map((t) => t.query)).toEqual(["acme login", "step counter app"]);
    expect(comparisonTargets(s, "Acme").map((t) => t.query)).toEqual(["step counter app"]);
    expect(pageCheckTargets(s, "Acme")).toEqual([`${SITE}/step-counter-app`]);
  });

  test("a product's own page is not a roundup; video is not a thread to answer", () => {
    for (const t of ["StepUp - The Best Step Challenge App", "Best practices for software teams", "Top Gun 2 review", "Acme | The top-rated step app", "Trello Alternatives | Asana"]) {
      expect([t, isRoundupTitle(t)]).toEqual([t, false]);
    }
    for (const t of ["10 Best Step Challenge Apps", "Best Fitness Challenge Apps 2026: Friends, Steps, or Stakes", "248+ Best Step Challenge Apps for iPhone (2026)", "The 9 best AI visibility tools in 2026", "Master Your Step Challenge: Top Apps and Devices for Walkers", "7 Trello Alternatives for Small Teams", "Best alternatives to Trello"]) {
      expect([t, isRoundupTitle(t)]).toEqual([t, true]);
    }
    expect(resultKind("www.youtube.com", "Best step apps")).toBe("social");
    expect(resultKind("apps.microsoft.com", "Step app")).toBe("store");
    expect(resultKind("old.reddit.com", "Step apps?")).toBe("community");
  });

  test("the customer's name is looked for as a word, by brand and by site", () => {
    expect(mentionNames("Acme", "getacme.com")).toEqual(["acme"]);
    expect(mentionNames(null, "blog.step-racers.co.uk")).toEqual(["step racers"]);
    expect(mentionNames(null, "cal.com")).toEqual([]);
    expect(mentionsName("Acme is our top pick. Acme's app rocks.", mentionNames("Acme", "getacme.com"))).toBe(true);
    expect(mentionsName("We tried Step Racers and step-racers.", ["stepracers"])).toBe(true);
    expect(mentionsName("A notional idea, nothing more.", ["notion"])).toBe(false);
    expect(mentionsName("Anything at all", [])).toBeNull();
    // A mention far down a long page is still found.
    expect(extractPageContent(`<main><p>${"word ".repeat(40_000)} Acme</p></main>`).text.endsWith("Acme")).toBe(true);
  });

  const above = (over: Partial<RankComparison["above"][number]>[]): RankComparison["above"] =>
    over.map((o, i) => ({ url: `https://s${i}.test/`, domain: `s${i}.test`, title: "A page", position: i + 1, kind: "page", ok: true, words: 1700, hasTable: true, hasFaq: true, mentionsYou: false, ...o }));
  const comparison = (rows: RankComparison["above"], own: Partial<RankComparison["own"]> = {}, extra: Partial<RankComparison> = {}): RankComparison => ({
    query: "q", checkedAt: "2026-12-10T00:00:00Z", country: "usa", mentionName: "Acme", ownPosition: null,
    own: { url: P, ok: true, words: 900, hasTable: false, hasFaq: false, ...own }, above: rows, missingTopics: [], ...extra,
  });

  test("list advice says where the name was found and never tells you to ask 'the others' when there are none", () => {
    const lists = above([{ kind: "roundup", title: "10 Best X Apps", mentionsYou: true }, { kind: "roundup", title: "Top X Tools", mentionsYou: true }]);
    const all = rankingAdvice({ page: P, comparison: comparison(lists, { hasTable: true, hasFaq: true }) })!.todo[0]!;
    expect(all).toEndWith("We found “Acme” in s0.test and s1.test. Check how each one describes you.");
    expect(all).not.toContain("the others");
    const mixed = rankingAdvice({ page: P, comparison: comparison(above([{ kind: "roundup", title: "10 Best X Apps", mentionsYou: true }, { kind: "roundup", title: "Top X Tools", mentionsYou: false }, { kind: "roundup", title: "5 Best X", ok: false, mentionsYou: null }]), { hasTable: true, hasFaq: true }) })!.todo[0]!;
    expect(mixed).toContain("3 of the 3 results above you look like “best of” lists");
    expect(mixed).toEndWith("We found “Acme” in s0.test. We read s1.test and couldn't find “Acme” there: if it's independent, start by asking to be added.");
  });

  test("video results get their own advice, and an app is not assumed", () => {
    const a = rankingAdvice({ page: P, comparison: comparison(above([{ kind: "social", domain: "youtube.com", ok: false }, { kind: "store", domain: "play.google.com", ok: false }]), { hasTable: true, hasFaq: true }) })!;
    expect(a.todo.join(" ")).toContain("If you have one, the name and description of its store listing");
    expect(a.todo.join(" ")).toContain("Results from youtube.com rank above you for this search. If they are videos or posts,");
    expect(a.todo.join(" ")).not.toContain("can't take");
    expect(a.todo.join(" ")).not.toContain("community thread");
  });

  test("nothing is said about content when our fetch saw an almost empty page", () => {
    expect(rankingAdvice({ page: P, comparison: comparison(above([{}, {}, {}]), { words: 0 }) })).toBeNull();
    const real = rankingAdvice({ page: P, comparison: comparison(above([{}, {}, {}])) })!.todo.join(" ");
    expect(real).toContain("We counted about 900 words on /p; the pages we read above it have about 1,700.");
    expect(real).toContain("3 of the 3 pages we read above you have a table and we couldn't find one on /p.");
    expect(real).toContain("we couldn't find one on /p. Add one.");
  });

  test("sections come from ordinary pages only, without site furniture", async () => {
    const pg = (h2: string[]): PageContent => ({ words: 500, headings: h2, hasTable: false, hasFaq: false, text: "" });
    expect(missingTopics({ query: "step app", own: pg([]), above: [pg(["Recent Posts", "Join our newsletter", "Team leaderboards", "Related articles"]), pg(["Recent posts", "Join our newsletter", "Team leaderboards"])] })).toEqual([
      { heading: "Team leaderboards", pages: 2 },
    ]);
    const OWN = "https://www.example.com/own";
    const html = (h2: string[]) => `<html><head><title>t</title></head><body><main><h1>Step app</h1>${h2.map((h) => `<h2>${h}</h2><p>${"word ".repeat(60)}</p>`).join("")}</main></body></html>`;
    const pages: Record<string, string> = { [OWN]: html(["How it works"]), "https://r1.test/": html(["Strava", "Pacer"]), "https://r2.test/": html(["Strava", "Pacer"]) };
    const c = (await compareWithRanking({
      query: "step app", ownUrl: OWN, siteUrl: "sc-domain:example.com", resolve: async () => ["93.184.216.34"],
      serp: async () => [{ position: 1, url: "https://r1.test/", domain: "r1.test", title: "10 Best Step Apps" }, { position: 2, url: "https://r2.test/", domain: "r2.test", title: "Top 5 Step Apps" }],
      fetchImpl: (async (u: string) => new Response(pages[u] ?? "", { status: pages[u] ? 200 : 404, headers: { "content-type": "text/html" } })) as unknown as typeof fetch,
    }))!;
    // Two lists both have "Strava" and "Pacer" headings: products, not sections to add.
    expect(c.missingTopics).toEqual([]);
  });

  test("a comparison made while our own page couldn't be read is not kept for the week", async () => {
    let calls = 0;
    const serp = async () => (calls++, [{ position: 1, url: "https://r1.test/", domain: "r1.test", title: "A page" }]);
    const f = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const args = { items: [{ query: "q", page: "https://www.example.com/own" }], siteUrl: "sc-domain:example.com", serp, fetchImpl: f, resolve: async () => ["93.184.216.34"] };
    const first = await compareQueries({ ...args, now: new Date("2026-12-10T00:00:00Z") });
    expect(first.comparisons.q!.own.ok).toBe(false);
    await compareQueries({ ...args, previous: first.comparisons, now: new Date("2026-12-11T00:00:00Z") });
    expect(calls).toBe(2);
  });

  test("the sync passes the brand name on and keeps check failures out of the customer's import status", async () => {
    const key = randomBytes(32);
    const patches: Record<string, unknown>[] = [];
    let saved: GscSnapshot | null = null;
    let checkedFor: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      if (String(url).includes("oauth2")) return Response.json({ access_token: "t", expires_in: 3600 });
      const body = JSON.parse(String(init.body)) as { dimensions: string[]; endDate: string; startDate: string };
      const dims = body.dimensions.join(",");
      const current = body.endDate >= "2026-12-01";
      const rows =
        dims === "date" ? [{ keys: [body.endDate], clicks: 10, impressions: 100, ctr: 0.1, position: 5 }]
        : dims === "country" ? [{ keys: ["gbr"], clicks: 9, impressions: 10, ctr: 0.5, position: 3 }, { keys: ["usa"], clicks: 1, impressions: 900, ctr: 0.01, position: 9 }]
        : dims === "query" ? [{ keys: ["acme login"], clicks: 5, impressions: 500, ctr: 0.01, position: current ? 5.4 : 1.2 }, { keys: ["step counter app"], clicks: 1, impressions: 300, ctr: 0.01, position: 12 }]
        : dims === "query,page" ? [{ keys: ["acme login", "https://x.com/login"], clicks: 5, impressions: 500, ctr: 0.01, position: 5.4 }, { keys: ["step counter app"], clicks: 1, impressions: 300, ctr: 0.01, position: 12 }].map((r) => ({ ...r, keys: r.keys.length === 2 ? r.keys : [r.keys[0]!, "https://x.com/app"] }))
        : [];
      return Response.json({ rows });
    }) as unknown as typeof fetch;
    const conn = { id: "c", brand_id: "b", user_id: "u", site_url: "sc-domain:x.com", refresh_token_enc: encryptToken("r", key), status: "active" };
    const asked: (string | null | undefined)[] = [];
    const r = await syncGscConnection({
      conn, key, clientId: "id", clientSecret: "s", fetchImpl, now: new Date("2026-12-10T18:00:00Z"),
      store: {
        saveSnapshot: async ({ snapshot }) => void (saved = snapshot),
        updateConnection: async (_c, patch) => void patches.push(patch),
        loadBrandName: async () => "Acme",
      },
      pageChecker: async (_s, targets) => ((checkedFor = targets), null),
      serp: async (q, opts) => {
        asked.push(`${q}|${opts?.country}`);
        throw new Error("search results provider returned HTTP 402");
      },
    });
    expect(r.ok).toBe(true);
    expect(saved!.topCountry).toBe("gbr");
    // The branded search is skipped; the other is looked up in the site's main country.
    expect(checkedFor).toEqual(["https://x.com/app"]);
    expect(asked).toEqual(["step counter app|gbr"]);
    expect(saved!.warnings.join(" ")).toContain("HTTP 402");
    expect(patches.at(-1)!.last_sync_error).toBeNull();
  });
});

describe("reading real-world and broken pages", () => {
  const P = "https://www.example.com/p";

  test("a > inside an attribute doesn't end the tag", () => {
    const html = `<html><head><title>T</title></head><body><a class="[&>svg]:size-4 btn" href="/pricing">Pricing</a><a data-x="a>b" href='/pricing'>Plans</a><h1 class="[&>span]:block text-xl">Step counter app</h1><p title="it's > fine">Body text here.</p></body></html>`;
    const f = extractPageFacts(html, P, new Set(["example.com/pricing"]));
    expect(f.links).toEqual([{ to: "example.com/pricing", text: "Pricing" }, { to: "example.com/pricing", text: "Plans" }]);
    expect(f.h1).toEqual(["Step counter app"]);
    expect(extractPageContent(html).text).toBe("Pricing Plans Step counter app Body text here.");
    // A quote that is never closed, or closed far away, doesn't swallow the page.
    expect(extractPageFacts(`<p data-x=">broken</p><h1>Still here</h1><p>plain text</p>`, P, new Set()).h1).toEqual(["Still here"]);
    expect(extractPageFacts(`<p data-x=">broken</p><h1>Still here</h1><p>${"word ".repeat(1000)} "late" quote</p>`, P, new Set()).h1).toEqual(["Still here"]);
  });

  test("accented words written as entities match the search", () => {
    const html = `<html><head><title>Caf&eacute; con leche recetas</title></head><body><h1>Caf&eacute; con leche recetas</h1><p>Nuestras recetas de caf&eacute; con leche, &Uuml;bung &amp; m&aacute;s.</p></body></html>`;
    const f = extractPageFacts(html, P, new Set());
    expect(f.title).toBe("Café con leche recetas");
    expect(f.opening).toContain("Übung & más");
    expect(coverage(f.title, "café con leche recetas")).toBe("phrase");
    expect(coverage("歩数計アプリ おすすめ", "歩数計 アプリ")).toBe("phrase");
    // Soft hyphens in long words don't split them.
    const de = extractPageFacts("<h1>Versicherungs&shy;vergleich f&uuml;r Familien</h1>", P, new Set());
    expect(de.h1).toEqual(["Versicherungsvergleich für Familien"]);
    expect(coverage(de.h1[0]!, "versicherungsvergleich")).toBe("phrase");
    expect(coverage(`Versicherungs${String.fromCharCode(0xad)}vergleich`, "versicherungsvergleich")).toBe("phrase");
  });

  test("an H1 in a signup form, or after an unclosed <dt>, is still found", () => {
    const hero = `<body><form class="hero"><h1>Step counter app</h1><input name="email"><button>Start</button></form><p>${"word ".repeat(40)}</p><form><input name="q"></form></body>`;
    expect(extractPageFacts(hero, P, new Set()).h1).toEqual(["Step counter app"]);
    expect(extractPageFacts("<dl><dt>Price<dd>Free</dl><h1>Step counter app</h1><p>x</p>", P, new Set()).h1).toEqual(["Step counter app"]);
    expect(extractPageContent("<main><button><h3>Team leaderboards</h3></button><p>x</p></main>").headings).toEqual(["Team leaderboards"]);
    // A heading or question split into lines with <div> or <p> is still one heading.
    expect(extractPageFacts('<h1 class="hero"><div class="line">Step counter app</div><div class="line">for busy teams</div></h1><p>x</p>', P, new Set()).h1).toEqual(["Step counter app for busy teams"]);
    expect(extractPageFacts("<h1><p>Step counter app</p></h1>", P, new Set()).h1).toEqual(["Step counter app"]);
    expect(extractPageContent("<main><h2><div>Team leaderboards</div></h2></main>").headings).toEqual(["Team leaderboards"]);
    const q = (t: string) => `<details><summary><div>${t}</div></summary><p>a</p></details>`;
    expect(extractPageContent(`<main>${q("Is it free?")}${q("Does it sync?")}${q("Who is it for?")}</main>`).hasFaq).toBe(true);
    expect(extractPageContent("<main><h4>Is it free?</h4><h4>Does it sync?</h4><h4>Who is it for?</h4></main>").hasFaq).toBe(true);
    expect(extractPageContent('<main><h2 id="faq">Got questions?</h2></main>').hasFaq).toBe(true);
    // Many H1s followed by many navigation blocks used to take seconds.
    const start = performance.now();
    extractPageFacts("<h1>".repeat(100_000) + "<nav></nav>".repeat(75_000), P, new Set());
    extractPageFacts("<h1>".repeat(100_000) + "<form></form>".repeat(60_000), P, new Set());
    expect(performance.now() - start).toBeLessThan(1500);
  });

  test("an FAQ needs more than the word 'questions', a menu link or three buttons", () => {
    const no = [
      "<main><h2>10 interview questions to ask a designer</h2><p>x</p></main>",
      '<main><ul><li><a class="menu-item faq" href="/faq">FAQ</a></li></ul><p>x</p></main>',
      "<main><button>Ready to start?</button><button>Need help?</button><button>Still unsure?</button></main>",
    ];
    for (const html of no) expect([html, extractPageContent(html).hasFaq]).toEqual([html, false]);
    const yes = [
      "<main><h2>Questions</h2><p>x</p></main>",
      "<main><h2>Frequently asked questions</h2></main>",
      '<main><button aria-expanded="false">Is it free?</button><button aria-expanded="false">Does it sync?</button><button aria-expanded="false">Who is it for?</button></main>',
      '<main><div class="home-faq"><p>x</p></div></main>',
    ];
    for (const html of yes) expect([html, extractPageContent(html).hasFaq]).toEqual([html, true]);
  });

  test("only the brand's name, or else the site's own, is looked for", () => {
    expect(mentionNames("GetResponse", "getresponse.com")).toEqual(["getresponse"]);
    expect(mentionsName("We waited for a response from support.", mentionNames("GetResponse", "getresponse.com"))).toBe(false);
    expect(mentionsName("Write better copy with these tools.", mentionNames("Copy.ai", "copy.ai"))).toBe(false);
    expect(mentionsName("We like Copy.ai for this.", mentionNames("Copy.ai", "copy.ai"))).toBe(true);
    expect(mentionsName("An open platform.", mentionNames("OpenAI", "openai.com"))).toBe(false);
    expect(mentionsName("Deploy on Vercel.", mentionNames("Acme", "acme.vercel.app"))).toBe(false);
    // With no brand name, a hosting domain gives nothing to look for.
    expect(mentionNames(null, "acme.vercel.app")).toEqual([]);
    expect(mentionNames(null, "getacme.com")).toEqual(["getacme"]);
    // A legal suffix isn't part of how anyone writes the name.
    expect(mentionNames("Acme Inc.", "acme.com")).toEqual(["acme"]);
    expect(brandCore("Acme, LLC")).toBe("Acme");
    expect(brandCore("Co Ltd")).toBe("Co Ltd");
    // "Co" can be part of the name, so it stays.
    expect(brandCore("Paper Co.")).toBe("Paper Co.");
    expect(mentionsName("Acme is listed here.", mentionNames("Acme Inc.", "acme.com"))).toBe(true);
  });

  describe("the pinned fetch", () => {
    const serve = (handler: (req: IncomingMessage, res: ServerResponse) => void) =>
      new Promise<{ url: URL; close: () => void }>((ok) => {
        const srv = createServer(handler).listen(0, "127.0.0.1", () => ok({ url: new URL(`http://pinned.invalid:${(srv.address() as AddressInfo).port}/`), close: () => srv.closeAllConnections?.() ?? srv.close() }));
      });
    const get = (url: URL, ms = 3000) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ms);
      return pinnedGet(url, "127.0.0.1", {}, ctrl.signal, (s) => s === 200).finally(() => clearTimeout(timer));
    };
    const HTML = "<html><head><title>Whole page</title></head><body><h1>Hi</h1></body></html>";

    test("goes to the pinned address whatever the name, and reads gzip and a declared charset", async () => {
      const s = await serve((req, res) => {
        if (req.url === "/latin1") return void res.writeHead(200, { "content-type": "text/html; charset=iso-8859-1" }).end(Buffer.from("<title>Caf\xe9</title>", "latin1"));
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(HTML));
      });
      try {
        // "pinned.invalid" doesn't resolve; the request still arrives.
        expect((await get(s.url)).body).toBe(HTML);
        expect((await get(new URL("/latin1", s.url))).body).toBe("<title>Café</title>");
      } finally {
        s.close();
      }
    });

    test("half a page is an error, never a page", async () => {
      const s = await serve((req, res) => {
        if (req.url === "/slow") return void res.writeHead(200, { "content-type": "text/html" }).write("<html><head><title>Half");
        if (req.url === "/cut") {
          res.writeHead(200, { "content-type": "text/html", "content-length": "5000" }).write("<html><head><title>Half");
          return void setTimeout(() => res.destroy(), 50);
        }
        if (req.url === "/badbr") return void res.writeHead(200, { "content-type": "text/html", "content-encoding": "br" }).end("this is not brotli");
        if (req.url === "/bomb") return void res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(40_000_000, 97)));
        res.writeHead(404).end();
      });
      try {
        await expect(get(new URL("/slow", s.url), 300)).rejects.toThrow();
        await expect(get(new URL("/cut", s.url))).rejects.toThrow();
        await expect(get(new URL("/badbr", s.url))).rejects.toThrow();
        // The size cap is the one intended partial read.
        expect((await get(new URL("/bomb", s.url))).body!.length).toBe(1_500_000);
        expect((await get(new URL("/missing", s.url))).body).toBeNull();
      } finally {
        s.close();
      }
    });

    test("a charset this runtime can't decode makes the page unread, not garbage", () => {
      expect(decodeBody(Buffer.from("<title>Caf\xe9</title>", "latin1"), "text/html; charset=windows-1252")).toBe("<title>Café</title>");
      expect(decodeBody(Buffer.from('<meta charset="iso-8859-1"><title>Caf\xe9</title>', "latin1"), "text/html")).toContain("Café");
      const cyrillic = Buffer.from([0xd8, 0xe0, 0xe3, 0xee, 0xec, 0xe5, 0xf0]);
      let out: string | null = null;
      try {
        out = decodeBody(cyrillic, "text/html; charset=windows-1251");
      } catch {
        out = null;
      }
      // Either decoded correctly (Node) or refused (Bun); never replacement characters.
      expect(out === null || out === "Шагомер").toBe(true);
    });

    test("a private address is refused before any request, including after a redirect", async () => {
      expect((await fetchHtml("http://127.0.0.1/", null)).html).toBeNull();
      expect((await fetchHtml("http://internal.example/", null, undefined, async () => ["10.0.0.5"])).html).toBeNull();
      const hop = (async (url: string) => (url.includes("public") ? new Response("", { status: 302, headers: { location: "http://internal.example/" } }) : new Response("<title>secret</title>", { headers: { "content-type": "text/html" } }))) as unknown as typeof fetch;
      expect((await fetchHtml("http://public.example/", null, hop, async (h) => (h === "internal.example" ? ["192.168.1.1"] : ["93.184.216.34"]))).html).toBeNull();
      // An empty 200 is not a page.
      const empty = (async () => new Response("  ", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
      expect((await fetchHtml("http://public.example/", null, empty, async () => ["93.184.216.34"])).html).toBeNull();
    });
  });
});
