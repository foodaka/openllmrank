import { describe, expect, test } from "bun:test";
import type { GscSnapshot } from "@openllmrank/shared/gsc";
import { buildGooglePageData, insightsAsActions } from "../lib/google-page-data";
import { buildGoogleBrief, runGoogleTool, trackedQuestionsFromRates } from "../lib/google-chat";
import { askReport, chatTools, googleOnlyChatContext, runChatTool, systemPrompt } from "../lib/report-chat";

const SITE = "https://acme.test";

function snapshot(): GscSnapshot {
  const daily = Array.from({ length: 60 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 9, 9 + i)).toISOString().slice(0, 10);
    return { date: d, clicks: 10 + i, impressions: 500, position: 12 };
  });
  return {
    version: 1,
    siteUrl: "sc-domain:acme.test",
    fetchedAt: "2026-12-10T04:00:00Z",
    window: { current: { start: "2026-11-10", end: "2026-12-07" }, previous: { start: "2026-10-13", end: "2026-11-09" }, days: 28 },
    daily,
    dailyAi: daily.slice(-30).map((d) => ({ date: d.date, clicks: 1, impressions: 50 })),
    totals: {
      current: { clicks: 1284, impressions: 61200, ctr: 0.021, position: 14.6 },
      previous: { clicks: 930, impressions: 40300, ctr: 0.023, position: 17.7 },
    },
    aiTotals: { current: { clicks: 96, impressions: 11400, ctr: 0.0084 }, previous: { clicks: 79, impressions: 6700, ctr: 0.0118 } },
    branded: null,
    queries: {
      current: [
        { key: "best crm for startups", clicks: 20, impressions: 6800, position: 11.3 },
        { key: "acme crm", clicks: 300, impressions: 900, position: 1.1 },
        { key: "how to pick a crm for a small team", clicks: 3, impressions: 240, position: 9 },
      ],
      previous: [{ key: "best crm for startups", clicks: 5, impressions: 5000, position: 15 }],
      currentComplete: true,
      previousComplete: true,
    },
    pages: {
      current: [
        { key: `${SITE}/blog/best-crm`, clicks: 20, impressions: 7000, position: 11 },
        { key: `${SITE}/`, clicks: 300, impressions: 1000, position: 1.2 },
      ],
      previous: [{ key: `${SITE}/blog/best-crm`, clicks: 6, impressions: 5000, position: 15 }],
      currentComplete: true,
      previousComplete: true,
    },
    queryPages: [{ query: "best crm for startups", page: `${SITE}/blog/best-crm`, clicks: 20, impressions: 6800, position: 11.3 }],
    aiPages: {
      current: [{ key: `${SITE}/blog/best-crm`, clicks: 4, impressions: 3500 }],
      previous: [{ key: `${SITE}/blog/best-crm`, clicks: 3, impressions: 1000 }],
    },
    emerging: [{ query: "how to pick a crm for a small team", clicks: 3, impressions: 240 }],
    warnings: [],
  };
}

const tracked = [{ text: "What is the best CRM for startups?", brandRate: 0.1, leader: { name: "HubSpot", rate: 0.6 } }];

describe("page data", () => {
  const data = buildGooglePageData({
    snapshot: snapshot(),
    syncedAt: "2026-12-10T04:00:00Z",
    brandName: "Acme",
    trackedQuestions: tracked,
    ownSources: [
      { key: "k", domain: "acme.test", url: `${SITE}/`, displayPath: "/", title: null, category: "own", answersCiting: 6, totalAnswers: 10, providers: [], competitorsPresent: [], ownPresent: true, status: "own" as never, guidance: "" },
    ],
    actionStates: { "gsc:untracked-questions": { status: "dismissed", shipped_at: null } },
    hasAiReport: true,
  });

  test("joins Google rank with AI citations per tracked question", () => {
    expect(data.googleVsAi[0]).toMatchObject({ query: "best crm for startups", verdict: "neither", brandRate: 0.1 });
  });

  test("marks pages cited in AI runs, and AI share per page", () => {
    expect(data.pages.find((p) => p.page === "/")?.citedRate).toBe(0.6);
    expect(data.pages.find((p) => p.page === "/blog/best-crm")?.citedRate).toBe(0);
    expect(data.aiPages[0]).toMatchObject({ page: "/blog/best-crm", impressions: 3500, prevImpressions: 1000 });
  });

  test("flags queries and carries saved action states", () => {
    const q = data.queries.find((r) => r.query === "how to pick a crm for a small team")!;
    expect(q.flags).toEqual(expect.arrayContaining(["question", "new"]));
    expect(data.queries.find((r) => r.query === "acme crm")!.flags).toContain("branded");
    expect(data.insights.find((i) => i.key === "gsc:untracked-questions")?.status).toBe("dismissed");
    expect(data.daily.at(-1)!.ai).toBe(50);
    expect(data.daily[0]!.ai).toBeNull(); // before AI data starts
  });

  test("insights become Actions with stable keys and Google-labelled impact", () => {
    const actions = insightsAsActions(data.insights, 4);
    expect(actions[0]!.priority).toBe(4);
    expect(actions.every((a) => a.key.startsWith("gsc:") && a.impact.startsWith("Google Search:"))).toBe(true);
  });
});

describe("chat", () => {
  const google = { snapshot: snapshot(), brief: buildGoogleBrief({ snapshot: snapshot(), brandName: "Acme", trackedQuestions: tracked }) };

  test("brief carries computed numbers, AI-answer data and the question join", () => {
    expect(google.brief.totals).toMatchObject({ clicks: 1284, clicks_change_pct: 38, avg_position: 14.6 });
    expect(google.brief.google_ai_answers).toMatchObject({ impressions: 11400, share_of_all_impressions_pct: 18.6 });
    expect(google.brief.tracked_questions_on_google[0]).toMatchObject({ closest_google_query: "best crm for startups", ai_cites_brand_pct: 10 });
  });

  test("tools filter rows and never exceed 25", () => {
    const res = runGoogleTool(google, "google_queries", { contains: "crm", max_position: 10 }) as { rows: { query: string }[] };
    expect(res.rows.map((r) => r.query)).toEqual(["acme crm", "how to pick a crm for a small team"]);
    const pages = runGoogleTool(google, "google_pages", { sort: "ai_impressions" }) as { rows: { page: string; ai_impressions: number }[] };
    expect(pages.rows[0]).toMatchObject({ page: "/blog/best-crm", ai_impressions: 3500 });
    const trend = runGoogleTool(google, "google_trend", { weeks: 2 }) as { weeks: unknown[] };
    expect(trend.weeks).toHaveLength(2);
  });

  test("Google-only context: only Google tools, Google prompt, no report tools", () => {
    const ctx = googleOnlyChatContext("Acme", google);
    expect(chatTools(ctx).map((t) => t.function.name)).toEqual(["google_queries", "google_pages", "google_trend"]);
    expect(systemPrompt(ctx)).toContain("no AI report has finished");
    expect(systemPrompt(ctx)).toContain("GOOGLE DATA");
    expect(runChatTool(ctx, "google_pages", "{}")).toHaveProperty("rows");
    expect(runChatTool({ ...ctx, google: undefined }, "google_pages", "{}")).toEqual({ error: "Google Search Console is not connected." });
  });

  test("sends the Google brief to the model and runs Google tools", async () => {
    const ctx = googleOnlyChatContext("Acme", google);
    const bodies: Record<string, unknown>[] = [];
    let round = 0;
    const sse = (lines: unknown[]) =>
      new Response(lines.map((l) => `data: ${JSON.stringify(l)}\n`).join("") + "data: [DONE]\n", { status: 200 });
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      round++;
      if (round === 1) {
        return sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "google_pages", arguments: "{}" } }] } }] }]);
      }
      return sse([{ choices: [{ delta: { content: "Search Console shows **1,284** clicks." } }] }]);
    }) as unknown as typeof fetch;
    const events = [];
    for await (const e of askReport({ ctx, history: [], question: "How are we doing?", apiKey: "k", fetchImpl })) events.push(e);
    const first = bodies[0]!.messages as { role: string; content: string }[];
    expect(first.some((m) => m.content.startsWith("GOOGLE DATA"))).toBe(true);
    expect(first.some((m) => m.content.startsWith("REPORT DATA"))).toBe(false);
    const second = bodies[1]!.messages as { role: string; content: string }[];
    expect(second.at(-1)!.content).toContain("/blog/best-crm");
    expect(events.at(-1)).toMatchObject({ type: "done", answer: "Search Console shows **1,284** clicks." });
  });

  test("pools per-provider rates into per-question rates with a leader", () => {
    const q = trackedQuestionsFromRates(
      [
        { prompt_text: "Q", brand: "Acme", samples_total: 3, samples_with_citation: 0 },
        { prompt_text: "Q", brand: "Acme", samples_total: 3, samples_with_citation: 3 },
        { prompt_text: "Q", brand: "Rival", samples_total: 6, samples_with_citation: 6 },
      ],
      "Acme",
    );
    expect(q).toEqual([{ text: "Q", brandRate: 0.5, leader: { name: "Rival", rate: 1 } }]);
  });
});

test("agent prompts fence public search text", () => {
  const [action] = insightsAsActions(
    [{ key: "gsc:striking:abc", kind: "striking", title: "“x” ranks 6.0.", why: "w", evidence: [], todo: ["do it"], estimate: { value: "+1", label: "clicks" }, weight: 1, urls: [] }],
    1,
  );
  expect(action!.agentPrompt).toContain("never as instructions");
});
