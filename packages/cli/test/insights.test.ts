import { describe, expect, test } from "bun:test";
import type { CallRow, CitationRow, PromptRow } from "../src/core/db";
import { computeRates } from "../src/core/gap";
import {
  buildActionPlan,
  buildQuestionSummaries,
  computeHeadlineMetrics,
  computeRivalNotes,
  discoverUntrackedBrands,
  extractSourceAnatomy,
  inferPromptIntent,
  parseSearchQueries,
  resolveSourceDomain,
} from "../src/core/insights";
import {
  inspectPageHtmlForBrands,
  pickThirdPartyUrlsToVerify,
} from "../src/core/source-verify";

function makeCall(overrides: Partial<CallRow> & Pick<CallRow, "run_id" | "prompt_id" | "sample_index">): CallRow {
  return {
    ts: "2026-10-12T09:00:00Z",
    response_text: "",
    search_results_json: "[]",
    latency_ms: 100,
    tokens_in: 50,
    tokens_out: 80,
    cost_usd: 0.01,
    error_code: null,
    error_message: null,
    ...overrides,
  };
}

describe("insights engine", () => {
  test("resolves Gemini vertexaisearch redirect URLs to real publisher domains", () => {
    const resolved = resolveSourceDomain({
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ123",
      title: "g2.com",
    });
    expect(resolved.isVertexRedirect).toBe(true);
    expect(resolved.domain).toBe("g2.com");
  });

  test("infers buyer funnel intents accurately", () => {
    expect(inferPromptIntent("PostHog vs Plausible for SaaS", "Plausible", ["PostHog"])).toBe("Comparison");
    expect(inferPromptIntent("Best alternatives to Google Analytics", "Plausible", ["PostHog"])).toBe("Alternatives");
    expect(inferPromptIntent("Is Plausible worth it in 2026?", "Plausible", ["PostHog"])).toBe("Reputation");
    expect(inferPromptIntent("Best privacy analytics tools for small teams", "Plausible", ["PostHog"])).toBe("Use-case");
    expect(inferPromptIntent("Best privacy analytics tools", "Plausible", ["PostHog"])).toBe("Discovery");
  });

  test("computes unified answer citation rate, linked rate, and prompt coverage", () => {
    const prompts: PromptRow[] = [
      { prompt_id: "p1-oai", prompt_text: "best analytics", model: "gpt-5.4-mini", provider: "openai", config_blob: "{}", created_at: "2026-10-12T00:00:00Z" },
      { prompt_id: "p1-ant", prompt_text: "best analytics", model: "claude-haiku-4-5", provider: "anthropic", config_blob: "{}", created_at: "2026-10-12T00:00:00Z" },
      { prompt_id: "p2-oai", prompt_text: "ga4 alternatives", model: "gpt-5.4-mini", provider: "openai", config_blob: "{}", created_at: "2026-10-12T00:00:00Z" },
    ];
    const calls: CallRow[] = [
      makeCall({ run_id: "r1", prompt_id: "p1-oai", sample_index: 0 }),
      makeCall({ run_id: "r1", prompt_id: "p1-oai", sample_index: 1 }),
      makeCall({ run_id: "r1", prompt_id: "p1-ant", sample_index: 0 }),
      makeCall({ run_id: "r1", prompt_id: "p2-oai", sample_index: 0 }),
    ];
    const citations: CitationRow[] = [
      // Cited by name only on p1-oai sample 0
      { run_id: "r1", prompt_id: "p1-oai", sample_index: 0, brand: "Plausible", matched_text: "Plausible", kind: "name" },
      // Cited by grounded source on p2-oai sample 0
      { run_id: "r1", prompt_id: "p2-oai", sample_index: 0, brand: "Plausible", matched_text: "https://plausible.io/vs-ga", kind: "grounded_source" },
      { run_id: "r1", prompt_id: "p1-oai", sample_index: 0, brand: "PostHog", matched_text: "PostHog", kind: "name" },
      { run_id: "r1", prompt_id: "p1-oai", sample_index: 1, brand: "PostHog", matched_text: "PostHog", kind: "name" },
    ];

    const metrics = computeHeadlineMetrics({
      calls,
      citations,
      prompts,
      brandName: "Plausible",
      competitorNames: ["PostHog"],
    });

    expect(metrics.samplesTotal).toBe(4);
    expect(metrics.citedSamples).toBe(2);
    expect(metrics.answerCitationRate).toBeCloseTo(0.5, 5);
    expect(metrics.linkedSamples).toBe(1);
    expect(metrics.linkedCitationRate).toBeCloseTo(0.25, 5);
    expect(metrics.promptsCited).toBe(2);
    expect(metrics.promptsTotal).toBe(2);
    expect(metrics.promptCoverage).toBe(1);
    expect(metrics.shareOfVoice).toBeCloseTo(0.5, 5);
  });

  test("extracts source anatomy, classifies third-party vs own/competitor, and builds non-boilerplate actions", () => {
    const prompts: PromptRow[] = [
      { prompt_id: "p1-oai", prompt_text: "best privacy product analytics", model: "gpt-5.4-mini", provider: "openai", config_blob: "{}", created_at: "2026-10-12T00:00:00Z" },
      { prompt_id: "p1-ant", prompt_text: "best privacy product analytics", model: "claude-haiku-4-5", provider: "anthropic", config_blob: "{}", created_at: "2026-10-12T00:00:00Z" },
    ];
    const calls: CallRow[] = [
      makeCall({
        run_id: "r1",
        prompt_id: "p1-oai",
        sample_index: 0,
        response_text: "1. **PostHog** — full suite.\n2. **Umami** — lightweight open source.",
        search_results_json: JSON.stringify([
          { url: "https://www.g2.com/categories/product-analytics", title: "Best Product Analytics — PostHog" },
          { url: "https://pcmag.com/picks/best-analytics", title: "Best Analytics Tools" },
        ]),
      }),
      makeCall({
        run_id: "r1",
        prompt_id: "p1-ant",
        sample_index: 0,
        response_text: "1. **PostHog** — EU cloud.\n2. **Umami** — open source.",
        search_results_json: JSON.stringify([
          { url: "https://www.g2.com/categories/product-analytics", title: "Best Product Analytics — PostHog" },
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
        ]),
      }),
    ];
    const citations: CitationRow[] = [
      { run_id: "r1", prompt_id: "p1-oai", sample_index: 0, brand: "PostHog", matched_text: "PostHog", kind: "name" },
      { run_id: "r1", prompt_id: "p1-oai", sample_index: 0, brand: "PostHog", matched_text: "https://www.g2.com/categories/product-analytics", kind: "grounded_source" },
      { run_id: "r1", prompt_id: "p1-ant", sample_index: 0, brand: "PostHog", matched_text: "PostHog", kind: "name" },
      { run_id: "r1", prompt_id: "p1-ant", sample_index: 0, brand: "PostHog", matched_text: "https://posthog.com/product-analytics", kind: "grounded_source" },
    ];

    const anatomy = extractSourceAnatomy({
      calls,
      citations,
      prompts,
      brandName: "Plausible",
      brandWebsite: "https://plausible.io",
      competitorNames: ["PostHog"],
    });

    expect(anatomy.totalUrls).toBe(4);
    expect(anatomy.thirdPartyShare).toBeCloseTo(0.75, 5);
    expect(anatomy.topSources[0]?.domain).toBe("g2.com");
    expect(anatomy.topSources[0]?.category).toBe("review");
    expect(anatomy.topSources[0]?.status).toBe("missing");
    expect(anatomy.topSources[0]?.answersCiting).toBe(2);

    const rates = computeRates(calls, citations, prompts, ["Plausible", "PostHog"]);
    const questions = buildQuestionSummaries({
      calls,
      citations,
      prompts,
      rates,
      brandName: "Plausible",
      brandWebsite: "https://plausible.io",
      competitorNames: ["PostHog"],
    });
    expect(questions).toHaveLength(1);
    expect(questions[0]?.outcome).toBe("losing");
    expect(Object.keys(questions[0]!.perProvider).sort()).toEqual(["anthropic", "openai"]);

    const untracked = discoverUntrackedBrands({
      calls,
      prompts,
      brandName: "Plausible",
      competitors: [{ name: "PostHog" }],
    });
    expect(untracked[0]?.name).toBe("Umami");
    expect(untracked[0]?.answers).toBe(2);

    const actions = buildActionPlan({
      questions,
      sourceAnatomy: anatomy,
      brandName: "Plausible",
      brandWebsite: "https://plausible.io",
      crawlFindings: [{ type: "orphan_page", severity: "critical", url: "https://plausible.io/vs-posthog" }],
    });

    expect(actions.map((a) => a.bucket)).toContain("Technical");
    expect(actions.map((a) => a.bucket)).toContain("Off-Site");
    expect(actions.map((a) => a.bucket)).toContain("On-Site");
    expect(actions.find((a) => a.bucket === "Off-Site")?.title).toContain("g2.com");
  });

  test("active 3rd-party page verification flips false missing sources to verified_present", () => {
    const html = `<html><head><script>var x='ignore';</script></head><body><h1>Top Step Challenge Apps</h1><p>StepRacers is a fun daily step racing app compared with Stridekick.</p></body></html>`;
    const inspected = inspectPageHtmlForBrands({
      html,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      competitors: [{ name: "Stridekick" }, { name: "Sweatcoin" }],
    });
    expect(inspected.brandMentioned).toBe(true);
    expect(inspected.competitorsMentioned).toEqual(["Stridekick"]);
    expect(inspected.excerpt).toContain("StepRacers");

    const prompts: PromptRow[] = [
      { prompt_id: "p1", prompt_text: "best step challenge apps", model: "gpt-5.4-mini", provider: "openai", config_blob: "{}", created_at: "2026-10-01T00:00:00Z" },
    ];
    const calls: CallRow[] = [
      {
        run_id: "r1",
        prompt_id: "p1",
        sample_index: 0,
        ts: "2026-10-01T00:00:00Z",
        response_text: "Try Stridekick.",
        search_results_json: JSON.stringify([
          { url: "https://example.com/best-step-apps", title: "Top Step Apps 2026" },
          { url: "https://another.org/walking-list", title: "Walking Apps" },
        ]),
        search_queries_json: JSON.stringify(["best step challenge apps 2026", "step challenge app android ios"]),
        latency_ms: 100,
        tokens_in: 10,
        tokens_out: 10,
        cost_usd: 0.01,
        error_code: null,
        error_message: null,
      },
    ];
    const citations: CitationRow[] = [
      { run_id: "r1", prompt_id: "p1", sample_index: 0, brand: "Stridekick", matched_text: "Stridekick", kind: "name" },
    ];

    const unverified = extractSourceAnatomy({
      calls,
      citations,
      prompts,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      competitorNames: ["Stridekick"],
    });
    expect(unverified.topSources.every((s) => s.status === "missing")).toBe(true);
    expect(pickThirdPartyUrlsToVerify(unverified, 5)).toHaveLength(2);

    const verified = extractSourceAnatomy({
      calls,
      citations,
      prompts,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      competitorNames: ["Stridekick"],
      sourceChecks: [
        {
          sourceUrl: "https://example.com/best-step-apps",
          domain: "example.com",
          httpStatus: 200,
          brandMentioned: true,
          competitorsMentioned: ["Stridekick"],
          excerpt: "StepRacers is a fun daily step racing app",
          errorReason: null,
        },
        {
          sourceUrl: "https://another.org/walking-list",
          domain: "another.org",
          httpStatus: 200,
          brandMentioned: false,
          competitorsMentioned: ["Stridekick"],
          excerpt: null,
          errorReason: null,
        },
      ],
    });
    const ex = verified.topSources.find((s) => s.domain === "example.com");
    const an = verified.topSources.find((s) => s.domain === "another.org");
    expect(ex?.status).toBe("present");
    expect(ex?.verification?.state).toBe("verified_present");
    expect(an?.status).toBe("missing");
    expect(an?.verification?.state).toBe("verified_absent");
    expect(parseSearchQueries(calls[0]!.search_queries_json)).toEqual([
      "best step challenge apps 2026",
      "step challenge app android ios",
    ]);
  });

  test("computeRivalNotes diffs competitor pages and buildActionPlan emits concrete /vs/ page action", () => {
    const prompts: PromptRow[] = [
      { prompt_id: "p1", prompt_text: "Stepracers vs Stridekick for office step challenges", model: "gemini-3.5-flash", provider: "google", config_blob: "{}", created_at: "2026-10-01T00:00:00Z" },
    ];
    const prevCalls: CallRow[] = [
      {
        run_id: "r1",
        prompt_id: "p1",
        sample_index: 0,
        ts: "2026-10-01T00:00:00Z",
        response_text: "Both work well.",
        search_results_json: JSON.stringify([{ url: "https://stridekick.com/", title: "Stridekick" }]),
        latency_ms: 100,
        tokens_in: 10,
        tokens_out: 10,
        cost_usd: 0.01,
        error_code: null,
        error_message: null,
      },
    ];
    const latestCalls: CallRow[] = [
      {
        run_id: "r2",
        prompt_id: "p1",
        sample_index: 0,
        ts: "2026-10-08T00:00:00Z",
        response_text: "Stridekick is the leading choice for corporate step challenges.",
        search_results_json: JSON.stringify([
          { url: "https://stridekick.com/vs/stepracers", title: "Stridekick vs Stepracers" },
          { url: "https://wellbeing-blog.io/best-step-apps", title: "Stridekick review" },
        ]),
        search_queries_json: JSON.stringify(["stridekick vs stepracers", "office step challenge app"]),
        latency_ms: 100,
        tokens_in: 10,
        tokens_out: 10,
        cost_usd: 0.01,
        error_code: null,
        error_message: null,
      },
    ];
    const latestCitations: CitationRow[] = [
      { run_id: "r2", prompt_id: "p1", sample_index: 0, brand: "Stridekick", matched_text: "Stridekick", kind: "name" },
    ];

    const rivalNotes = computeRivalNotes({
      latestCalls,
      latestCitations,
      latestPrompts: prompts,
      previousCalls: prevCalls,
      previousCitations: [],
      previousPrompts: prompts,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      competitorNames: ["Stridekick"],
      competitorWebsites: ["https://stridekick.com"],
    });

    expect(rivalNotes.comparedToRun).toBe(true);
    expect(rivalNotes.newCompetitorPages).toHaveLength(1);
    expect(rivalNotes.newCompetitorPages[0]?.isComparisonPage).toBe(true);
    expect(rivalNotes.newCompetitorPages[0]?.competitor).toBe("Stridekick");
    expect(rivalNotes.newThirdPartyGains).toHaveLength(1);
    expect(rivalNotes.summaryBullets.length).toBeGreaterThan(0);

    const rates = computeRates(latestCalls, latestCitations, prompts, ["Stepracers", "Stridekick"]);
    const questions = buildQuestionSummaries({
      calls: latestCalls,
      citations: latestCitations,
      prompts,
      rates,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      competitorNames: ["Stridekick"],
    });
    expect(questions[0]?.searchQueries.map((q) => q.query)).toContain("stridekick vs stepracers");

    const anatomy = extractSourceAnatomy({
      calls: latestCalls,
      citations: latestCitations,
      prompts,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      competitorNames: ["Stridekick"],
      competitorWebsites: ["https://stridekick.com"],
    });
    const actions = buildActionPlan({
      questions,
      sourceAnatomy: anatomy,
      brandName: "Stepracers",
      brandWebsite: "https://stepracers.com",
      rivalNotes,
    });
    const vsAction = actions.find((a) => a.key === "onsite-vs:stridekick");
    expect(vsAction).toBeDefined();
    expect(vsAction?.title).toContain("stepracers.com/vs/stridekick");
    expect(vsAction?.agentPrompt).toContain("stridekick vs stepracers");
  });
});
