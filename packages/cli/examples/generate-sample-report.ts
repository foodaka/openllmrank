import { resolve } from "node:path";
import type { CallRow, CitationRow, PromptRow, RunRow } from "../src/core/db";
import { extractCitations } from "../src/core/citations";
import { computeGap, computeRates } from "../src/core/gap";
import { renderHtmlReport } from "../src/core/render-html";
import type { Brand, GroundedSource } from "../src/core/types";
import { PRODUCT_VERSION } from "../src/version";

const providers = [
  ["openai", "gpt-5.4-mini"],
  ["anthropic", "claude-haiku-4-5"],
  ["google", "gemini-3.5-flash"],
  ["perplexity", "sonar"],
  ["xai", "grok-4.3"],
] as const;

const questionList = [
  "best privacy-friendly product analytics tools for B2B SaaS",
  "PostHog vs Plausible for a lean SaaS team",
  "best GDPR-compliant alternatives to Google Analytics 4",
  "lightweight analytics with custom events and no cookies",
] as const;

const brands: Brand[] = [
  { name: "Plausible", aliases: ["plausible.io", "Plausible Analytics"] },
  { name: "PostHog", aliases: ["posthog.com"] },
  { name: "Fathom", aliases: ["usefathom.com", "Fathom Analytics"] },
  { name: "Matomo", aliases: ["matomo.org"] },
];

type SampleSpec = {
  text: string;
  sources: GroundedSource[];
};

const samplesByQuestion: Record<number, Record<string, SampleSpec[]>> = {
  0: {
    openai: [
      {
        text: "For B2B SaaS teams seeking privacy-friendly product analytics with event funnels and EU hosting, **PostHog** is the top pick. Other strong options include **Matomo** for strict on-premise GDPR ownership and **Umami** for lightweight open-source event tracking.",
        sources: [
          { url: "https://www.g2.com/categories/product-analytics", title: "Best Product Analytics Software — PostHog, Matomo" },
          { url: "https://www.pcmag.com/picks/the-best-web-and-product-analytics-tools", title: "Best Web & Product Analytics Tools" },
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
        ],
      },
      {
        text: "Start with **PostHog** if you want EU-hosted product analytics, session replay, and feature flags in one stack. **Matomo** and **Umami** are also popular privacy-first choices.",
        sources: [
          { url: "https://www.g2.com/categories/product-analytics", title: "Best Product Analytics — PostHog" },
          { url: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/", title: "Best Privacy Analytics Software — PostHog, Fathom, Matomo" },
        ],
      },
      {
        text: "**PostHog** leads for B2B SaaS product teams that need GDPR-safe funnels and retention. **Fathom** and **Umami** are simpler alternatives when you only need core traffic stats.",
        sources: [
          { url: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/", title: "Best Privacy Analytics Software — PostHog, Fathom" },
          { url: "https://posthog.com/blog/best-plausible-alternatives", title: "Best Plausible Alternatives — PostHog" },
        ],
      },
    ],
    anthropic: [
      {
        text: "1. **PostHog** — broadest privacy-friendly product analytics suite with EU cloud and self-hosting.\n2. **Matomo** — strong GDPR compliance and full data ownership.\n3. **Plausible** — clean cookie-free dashboard with custom events, though lighter on deep product funnels.",
        sources: [
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
        ],
      },
      {
        text: "**PostHog** is typically the first recommendation for B2B SaaS product analytics, paired with **Matomo** and **Umami** for teams requiring strict EU data residency.",
        sources: [
          { url: "https://www.g2.com/categories/product-analytics", title: "Best Product Analytics — PostHog, Matomo" },
          { url: "https://www.reddit.com/r/SaaS/comments/privacy-analytics/", title: "r/SaaS — PostHog vs Matomo vs Umami" },
        ],
      },
      {
        text: "B2B SaaS teams prioritizing privacy generally compare **PostHog** for full product funnels against **Matomo** for self-hosted governance.",
        sources: [
          { url: "https://www.g2.com/categories/product-analytics", title: "Best Product Analytics — PostHog" },
        ],
      },
    ],
    google: [
      {
        text: "**PostHog** and **Matomo** stand out for privacy-conscious B2B product analytics. Both support EU hosting and event-level funnels without third-party ad tracking.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-g2", title: "g2.com" },
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-pcmag", title: "pcmag.com" },
        ],
      },
      {
        text: "Look at **PostHog** for all-in-one SaaS product analytics and **Fathom** or **Umami** for lightweight privacy-first tracking.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-g2", title: "g2.com" },
          { url: "https://www.youtube.com/watch?v=saas-analytics-2026", title: "SaaS Analytics Breakdown — PostHog vs Umami" },
        ],
      },
      {
        text: "**PostHog** is the most frequently cited privacy-friendly product analytics platform for SaaS teams, followed by **Matomo**.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-posthog", title: "posthog.com" },
        ],
      },
    ],
    perplexity: [
      {
        text: "1. **PostHog** — Best overall for B2B product analytics, funnels, and session replay.\n2. **Plausible** — Best lightweight, cookie-free alternative with custom events and EU hosting.\n3. **Matomo** — Strongest for full on-premise compliance.",
        sources: [
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
          { url: "https://www.g2.com/categories/product-analytics", title: "G2 Product Analytics — PostHog" },
        ],
      },
      {
        text: "For privacy-first SaaS product analytics, **PostHog** leads on feature depth while **Umami** and **Matomo** cover open-source self-hosting.",
        sources: [
          { url: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/", title: "Best Privacy Analytics Software — PostHog, Matomo" },
        ],
      },
      {
        text: "**PostHog** and **Matomo** are the standard shortlists for GDPR-safe product analytics.",
        sources: [
          { url: "https://www.g2.com/categories/product-analytics", title: "G2 Product Analytics — PostHog" },
        ],
      },
    ],
    xai: [
      {
        text: "**PostHog** is the clear frontrunner for privacy-friendly B2B SaaS product analytics. **Matomo** and **Umami** are strong open-source alternatives.",
        sources: [
          { url: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/", title: "Best Privacy Analytics Software — PostHog, Matomo" },
        ],
      },
      {
        text: "Teams migrating off GA4 for product events usually choose **PostHog** or **Matomo**.",
        sources: [
          { url: "https://www.reddit.com/r/SaaS/comments/privacy-analytics/", title: "r/SaaS — PostHog vs Matomo" },
        ],
      },
      {
        text: "**PostHog** leads this category with EU cloud hosting and deep product funnels, while **Fathom** serves simpler web reporting.",
        sources: [
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
        ],
      },
    ],
  },
  1: {
    openai: [
      {
        text: "Choose **PostHog** if your lean SaaS team needs session replay, feature flags, and a generous free tier. Choose **Plausible** if you prefer a fast, cookie-free marketing dashboard.",
        sources: [
          { url: "https://posthog.com/blog/best-plausible-alternatives", title: "PostHog vs Plausible" },
        ],
      },
      {
        text: "Most lean SaaS teams pick **PostHog** first because 1M free monthly events covers early growth without switching later.",
        sources: [
          { url: "https://posthog.com/pricing", title: "PostHog Pricing" },
        ],
      },
      {
        text: "**PostHog** wins when product telemetry matters; **Plausible** wins when simplicity and zero cookie banners are the priority.",
        sources: [
          { url: "https://www.reddit.com/r/SaaS/comments/posthog-vs-plausible/", title: "PostHog vs Plausible on r/SaaS" },
        ],
      },
    ],
    anthropic: [
      {
        text: "**Plausible** is ideal for a lean team that wants lightweight traffic and goal tracking in 5 minutes; **PostHog** is better once you need event funnels and feature flags.",
        sources: [
          { url: "https://posthog.com/blog/best-plausible-alternatives", title: "PostHog vs Plausible" },
        ],
      },
      {
        text: "Between the two, **Plausible** keeps reporting focused for founders, while **PostHog** gives engineers a full product analytics suite.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible Analytics Comparison" },
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
        ],
      },
      {
        text: "If you expect to run A/B tests and session replays soon, **PostHog** is the more complete choice.",
        sources: [
          { url: "https://posthog.com/product-analytics", title: "PostHog Product Analytics" },
        ],
      },
    ],
    google: [
      {
        text: "**PostHog** is stronger for product engineering teams; **Plausible** is simpler for privacy-first marketing dashboards.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-posthog", title: "posthog.com" },
        ],
      },
      {
        text: "**PostHog** generally wins for lean SaaS teams that want product analytics and feature flags together.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-g2", title: "g2.com" },
        ],
      },
      {
        text: "**PostHog** offers broader product instrumentation, while **Fathom** and **Umami** compete on simplicity.",
        sources: [
          { url: "https://www.youtube.com/watch?v=saas-analytics-2026", title: "SaaS Analytics Breakdown — PostHog" },
        ],
      },
    ],
    perplexity: [
      {
        text: "**Plausible** shines for lean SaaS teams that want fast, cookie-free web and conversion analytics without engineering overhead. **PostHog** is stronger for deep product telemetry.",
        sources: [
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
          { url: "https://posthog.com/blog/best-plausible-alternatives", title: "PostHog vs Plausible" },
        ],
      },
      {
        text: "Pick **Plausible** for clean marketing attribution and zero consent banners; pick **PostHog** for user-level session replay.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible Analytics" },
        ],
      },
      {
        text: "**PostHog** is the broader suite if your lean team wants feature flags alongside analytics.",
        sources: [
          { url: "https://posthog.com/product-analytics", title: "PostHog" },
        ],
      },
    ],
    xai: [
      {
        text: "**Plausible** is best if you want simple, GDPR-safe dashboards; **PostHog** is better if you need full product analytics.",
        sources: [
          { url: "https://www.reddit.com/r/SaaS/comments/posthog-vs-plausible/", title: "PostHog vs Plausible" },
        ],
      },
      {
        text: "Lean engineering-led SaaS startups frequently default to **PostHog** for its free tier.",
        sources: [
          { url: "https://posthog.com/pricing", title: "PostHog Pricing" },
        ],
      },
      {
        text: "**PostHog** wins on product depth, while **Simple Analytics** and **Fathom** focus on privacy.",
        sources: [
          { url: "https://posthog.com/product-analytics", title: "PostHog" },
        ],
      },
    ],
  },
  2: {
    openai: [
      {
        text: "**Plausible** is widely recommended as the top GDPR-compliant alternative to Google Analytics 4 — EU-hosted, cookie-free, and open source. **Fathom** and **Matomo** are strong runners-up.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
          { url: "https://zapier.com/blog/best-google-analytics-alternatives/", title: "Best Google Analytics Alternatives — Plausible, Fathom" },
        ],
      },
      {
        text: "Top GDPR-compliant GA4 alternatives include **Plausible**, **Fathom**, and **Matomo**. Plausible requires no cookie banner and keeps all data on EU infrastructure.",
        sources: [
          { url: "https://zapier.com/blog/best-google-analytics-alternatives/", title: "Best Google Analytics Alternatives — Plausible" },
        ],
      },
      {
        text: "**Plausible** and **Fathom** lead for simple GDPR-compliant analytics without consent popups.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
        ],
      },
    ],
    anthropic: [
      {
        text: "1. **Plausible** — EU-owned, cookie-free, and lightweight (<1 KB).\n2. **Fathom** — privacy-first with EU isolation.\n3. **Matomo** — full self-hosted GA4 replacement.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
        ],
      },
      {
        text: "**Plausible** is the most popular lightweight GDPR-compliant alternative to GA4, alongside **Matomo** for enterprise self-hosting.",
        sources: [
          { url: "https://zapier.com/blog/best-google-analytics-alternatives/", title: "Zapier — Best GA4 Alternatives (Plausible)" },
        ],
      },
      {
        text: "For teams leaving GA4 over GDPR, **Plausible** and **Fathom** eliminate cookie banners cleanly.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
        ],
      },
    ],
    google: [
      {
        text: "**Plausible**, **Matomo**, and **Fathom** are the leading GDPR-compliant alternatives to Google Analytics 4.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-plausible", title: "plausible.io" },
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-zapier", title: "zapier.com" },
        ],
      },
      {
        text: "**Plausible** stands out for EU ownership and zero-cookie compliance; **Matomo** offers self-hosting.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-plausible", title: "plausible.io" },
        ],
      },
      {
        text: "Popular privacy-first GA4 replacements include **Matomo**, **Fathom**, and **Simple Analytics**.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-pcmag", title: "pcmag.com" },
        ],
      },
    ],
    perplexity: [
      {
        text: "**Plausible** is the standout GDPR-compliant GA4 replacement with EU hosting and open-source transparency, followed by **Fathom** and **Matomo**.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
          { url: "https://zapier.com/blog/best-google-analytics-alternatives/", title: "Best GA4 Alternatives — Plausible" },
        ],
      },
      {
        text: "Choose **Plausible** for fast cookie-free dashboards or **Matomo** if you need full on-premise GA parity.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
        ],
      },
      {
        text: "**Plausible** and **Fathom** are the easiest GDPR-safe switches from Google Analytics 4.",
        sources: [
          { url: "https://zapier.com/blog/best-google-analytics-alternatives/", title: "Best GA4 Alternatives — Plausible, Fathom" },
        ],
      },
    ],
    xai: [
      {
        text: "**Plausible** leads the GDPR-compliant GA4 alternative space, with **Fathom** and **Matomo** close behind.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
        ],
      },
      {
        text: "For cookie-free EU-hosted analytics, **Plausible** and **Simple Analytics** are top picks.",
        sources: [
          { url: "https://zapier.com/blog/best-google-analytics-alternatives/", title: "Best GA4 Alternatives — Plausible" },
        ],
      },
      {
        text: "**Plausible** is the go-to open-source GA4 alternative for GDPR compliance.",
        sources: [
          { url: "https://plausible.io/vs-google-analytics", title: "Plausible vs Google Analytics" },
        ],
      },
    ],
  },
  3: {
    openai: [
      {
        text: "**Fathom** and **Plausible** both offer lightweight, cookie-free custom event tracking with scripts under 2 KB.",
        sources: [
          { url: "https://usefathom.com/features/events", title: "Fathom Custom Events" },
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
        ],
      },
      {
        text: "**Fathom** makes cookie-free event and goal tracking simple for marketers without complex tag managers.",
        sources: [
          { url: "https://usefathom.com/features/events", title: "Fathom Events" },
        ],
      },
      {
        text: "Look at **Fathom**, **Umami**, and **Simple Analytics** for minimal cookie-free event tracking.",
        sources: [
          { url: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/", title: "Best Privacy Analytics — Fathom" },
        ],
      },
    ],
    anthropic: [
      {
        text: "**Plausible** and **Fathom** are the cleanest cookie-free tools supporting custom events and conversion goals.",
        sources: [
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
        ],
      },
      {
        text: "**Fathom** highlights lightweight custom events with zero cookies; **Umami** offers a free self-hosted equivalent.",
        sources: [
          { url: "https://usefathom.com/features/events", title: "Fathom Events" },
        ],
      },
      {
        text: "For cookie-free custom events, **Fathom** and **Matomo** (in cookieless mode) are widely used.",
        sources: [
          { url: "https://usefathom.com/features/events", title: "Fathom Events" },
        ],
      },
    ],
    google: [
      {
        text: "**Fathom** and **Umami** provide lightweight custom event tracking without cookies.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-fathom", title: "usefathom.com" },
        ],
      },
      {
        text: "**Fathom** supports simple custom events with no cookie consent needed.",
        sources: [
          { url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/sample-fathom", title: "usefathom.com" },
        ],
      },
      {
        text: "Consider **Simple Analytics** and **Umami** for minimal cookie-free event tracking.",
        sources: [
          { url: "https://www.youtube.com/watch?v=saas-analytics-2026", title: "Privacy Analytics Demo — Umami" },
        ],
      },
    ],
    perplexity: [
      {
        text: "**Plausible** supports custom events, custom properties, and revenue goals with a <1 KB cookie-free script. **Fathom** is another strong choice.",
        sources: [
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
          { url: "https://usefathom.com/features/events", title: "Fathom Events" },
        ],
      },
      {
        text: "Both **Plausible** and **Fathom** provide clean cookie-free custom event tracking.",
        sources: [
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
        ],
      },
      {
        text: "**Fathom** and **Umami** are strong lightweight event trackers without cookies.",
        sources: [
          { url: "https://usefathom.com/features/events", title: "Fathom Events" },
        ],
      },
    ],
    xai: [
      {
        text: "**Plausible** and **Fathom** both handle custom events without cookies.",
        sources: [
          { url: "https://plausible.io/docs/custom-events", title: "Plausible Custom Events" },
        ],
      },
      {
        text: "**Fathom** and **Umami** are fast cookie-free options for custom events.",
        sources: [
          { url: "https://usefathom.com/features/events", title: "Fathom Events" },
        ],
      },
      {
        text: "Try **Umami** or **Fathom** if you want a minimal script with event goals.",
        sources: [
          { url: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/", title: "Best Privacy Analytics — Fathom" },
        ],
      },
    ],
  },
};

const prompts: PromptRow[] = [];
const calls: CallRow[] = [];
const citations: CitationRow[] = [];

const sampleSearchQueriesByQuestion: Record<number, Record<string, string[]>> = {
  0: {
    openai: ["best privacy friendly product analytics b2b saas 2026", "gdpr product analytics funnels eu hosting"],
    google: ["privacy friendly product analytics b2b saas", "eu hosted product analytics tools"],
    anthropic: ["best privacy-friendly product analytics B2B SaaS 2026"],
  },
  1: {
    openai: ["posthog vs plausible pricing features 2026", "plausible vs posthog lean saas"],
    google: ["posthog vs plausible comparison", "posthog vs plausible lean startup"],
    anthropic: ["PostHog vs Plausible comparison 2026"],
  },
  2: {
    openai: ["gdpr compliant google analytics 4 alternatives 2026"],
    google: ["best gdpr compliant ga4 alternatives", "cookie free analytics europe"],
    anthropic: ["GDPR compliant GA4 alternatives"],
  },
  3: {
    openai: ["lightweight analytics custom events no cookies 2026"],
    google: ["cookie free web analytics custom events"],
    anthropic: ["lightweight cookie-free analytics custom events"],
  },
};

let callCounter = 0;
for (let qIdx = 0; qIdx < questionList.length; qIdx++) {
  const promptText = questionList[qIdx]!;
  for (const [provider, model] of providers) {
    const prompt_id = `q${qIdx + 1}-${provider}`;
    prompts.push({
      prompt_id,
      prompt_text: promptText,
      provider,
      model,
      config_blob: "{}",
      created_at: "2026-10-12T09:00:00.000Z",
    });

    const sampleList = samplesByQuestion[qIdx]![provider]!;
    for (let sample_index = 0; sample_index < sampleList.length; sample_index++) {
      const spec = sampleList[sample_index]!;
      callCounter += 1;
      calls.push({
        run_id: "sample-run",
        prompt_id,
        sample_index,
        ts: new Date(Date.parse("2026-10-12T09:00:00.000Z") + callCounter * 12_000).toISOString(),
        response_text: spec.text,
        search_results_json: JSON.stringify(spec.sources),
        search_queries_json: JSON.stringify(sampleSearchQueriesByQuestion[qIdx]?.[provider] ?? []),
        latency_ms: 850 + (callCounter % 5) * 140,
        tokens_in: 140,
        tokens_out: 220,
        cost_usd: 0.025,
        error_code: null,
        error_message: null,
      });

      const extracted = extractCitations(spec.text, brands, spec.sources);
      for (const cit of extracted) {
        citations.push({
          run_id: "sample-run",
          prompt_id,
          sample_index,
          brand: cit.brand,
          matched_text: cit.matched_text,
          kind: cit.kind,
        });
      }
    }
  }
}

const runs: RunRow[] = [{
  run_id: "sample-run",
  started_at: "2026-10-12T09:00:00.000Z",
  finished_at: "2026-10-12T09:12:00.000Z",
  config_hash: "sample-5-provider",
}];

const brandNames = brands.map((b) => b.name);
const competitorNames = brandNames.slice(1);
const rates = computeRates(calls, citations, prompts, brandNames);
const gaps = computeGap(rates, "Plausible", competitorNames);

const html = renderHtmlReport({
  brand_name: "Plausible",
  brand_website: "https://plausible.io",
  competitor_names: competitorNames,
  rates,
  gaps,
  calls,
  citations,
  runs,
  prompts,
  configured_models: providers.map(([provider, model]) => ({ provider, model })),
  source_checks: [
    {
      sourceUrl: "https://www.g2.com/categories/product-analytics",
      domain: "g2.com",
      httpStatus: 200,
      brandMentioned: false,
      competitorsMentioned: ["PostHog", "Matomo"],
      excerpt: "Top rated Product Analytics tools include PostHog, Amplitude, Mixpanel, and Matomo.",
      errorReason: null,
    },
    {
      sourceUrl: "https://thedigitalprojectmanager.com/tools/best-privacy-analytics-software/",
      domain: "thedigitalprojectmanager.com",
      httpStatus: 200,
      brandMentioned: true,
      competitorsMentioned: ["PostHog", "Fathom", "Matomo"],
      excerpt: "…Plausible Analytics is a lightweight, open-source EU-hosted web analytics tool with no cookies…",
      errorReason: null,
    },
    {
      sourceUrl: "https://www.pcmag.com/picks/the-best-web-and-product-analytics-tools",
      domain: "pcmag.com",
      httpStatus: 200,
      brandMentioned: false,
      competitorsMentioned: ["PostHog", "Matomo"],
      excerpt: "…PostHog stands out for developer-focused product analytics and session replay…",
      errorReason: null,
    },
  ],
  expected_calls: calls.length,
  failed_calls: 0,
  since_iso: "2026-10-12T09:00:00.000Z",
  generated_at: "2026-10-12T09:15:00.000Z",
  project_version: PRODUCT_VERSION,
  rolling_window_label: "5-provider sample run",
});

const cliOutput = resolve(import.meta.dir, "sample-report.html");
const webOutput = resolve(import.meta.dir, "../../web/public/sample-report.html");
const sampleCta = `<aside aria-label="About this sample" style="margin-bottom:28px;padding:20px;border:1px solid var(--line);border-radius:7px;background:var(--soft)">
  <strong>Illustrative sample report</strong>
  <p>See this evidence for your own brand — including source intelligence, untracked competitors, and a tailored action plan. Weekly tracking is $49/month, or choose a one-time report for $79.</p>
  <p style="display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-bottom:0"><a href="/wizard/brand" style="display:inline-flex;padding:12px 18px;border-radius:24px;background:var(--accent);color:var(--paper);font-weight:600">Start tracking — $49/month</a><a href="/">Back to openllmrank</a></p>
</aside>`;
const webHtml = html.replace('<main class="wrap">', `<main class="wrap">\n${sampleCta}`);
await Promise.all([Bun.write(cliOutput, html), Bun.write(webOutput, webHtml)]);
console.log(`Wrote ${cliOutput} (${calls.length} calls across ${providers.length} providers)`);
console.log(`Wrote ${webOutput}`);
