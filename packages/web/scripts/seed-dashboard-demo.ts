#!/usr/bin/env bun
/**
 * Seeds the LOCAL Supabase stack with a realistic multi-brand tracking
 * account, so the dashboard prototype renders against real rows through real
 * RLS policies rather than hardcoded fixtures. See SPEC-DASHBOARD.md.
 *
 * Deliberately covers all three dashboard states at once:
 *
 *   Linear   11 weekly runs, rising 18% -> 41%   -> the full trend view
 *   Cal.com   8 weekly runs, flat with a dip     -> a "down" standfirst
 *   Resend    1 run only                         -> the single-run state
 *
 * Three brands sits at SCHEDULER_WEEKLY_MAX_BRANDS (3), so every brand runs
 * weekly; add a fourth to see the D12 monthly throttle in the UI.
 *
 * Refuses to run against anything but 127.0.0.1 / localhost.
 *
 *   bun run --cwd packages/web seed:demo
 *
 * With `--landing` it seeds one invented brand instead (Harborline CRM and
 * made-up rivals on .example domains), including the answers, cited sources
 * and searches behind its last two runs. That fills the workspace panels
 * (rival notes, query fan-out, verified sources, actions) for marketing
 * screenshots without putting invented numbers next to real company names.
 *
 *   bun run --cwd packages/web seed:demo -- --landing
 */

import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54331";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SERVICE_KEY) {
  console.error(
    "Missing SUPABASE_SERVICE_ROLE_KEY.\n" +
      "Run with: bun run --cwd packages/web seed:demo",
  );
  process.exit(1);
}

// Guardrail: this script deletes and rewrites a user's rows. Never let it
// point at a hosted project by accident.
if (!/127\.0\.0\.1|localhost/.test(URL)) {
  console.error(`Refusing to seed a non-local Supabase URL: ${URL}`);
  process.exit(1);
}

const db = createClient(URL, SERVICE_KEY, { auth: { persistSession: false } });

const DEMO_EMAIL = "demo@openllmrank.io";
const DEMO_PASSWORD = "demo-password-123";

const PROVIDERS = ["openai", "anthropic", "google", "perplexity", "xai"] as const;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type BrandSpec = {
  name: string;
  website: string;
  category: string;
  aliases: string[];
  competitors: string[];
  prompts: string[];
  /** One entry per run, oldest first. Own-brand citation rate 0..1. */
  curve: number[];
  /** Competitor name -> website, so their own pages are attributed to them. */
  competitorSites?: Record<string, string>;
  /** Also write calls, citations and sources for the last two runs. */
  detail?: boolean;
};

const DEFAULT_BRANDS: BrandSpec[] = [
  {
    name: "Linear",
    website: "https://linear.app",
    category: "project management software",
    aliases: ["Linear.app"],
    competitors: ["Jira", "Asana", "Monday.com"],
    prompts: [
      "What is the best project management tool for software teams?",
      "Which issue tracker should a startup use?",
      "Best Jira alternatives for engineering teams",
      "What project management software has the best keyboard shortcuts?",
      "Which product roadmap tool integrates with GitHub?",
    ],
    // Rising: a brand whose AEO work is paying off.
    curve: [0.18, 0.19, 0.22, 0.21, 0.26, 0.29, 0.28, 0.33, 0.36, 0.38, 0.41],
  },
  {
    name: "Cal.com",
    website: "https://cal.com",
    category: "scheduling software",
    aliases: ["Cal", "Calcom"],
    competitors: ["Calendly", "SavvyCal"],
    prompts: [
      "What is the best open source Calendly alternative?",
      "Which scheduling tool has the best API?",
      "Best meeting scheduler for developers",
      "Self-hosted appointment scheduling software",
    ],
    // Flat with a mid-window dip: the "down from" standfirst path.
    curve: [0.31, 0.33, 0.30, 0.24, 0.22, 0.27, 0.29, 0.28],
  },
  {
    name: "Resend",
    website: "https://resend.com",
    category: "transactional email API",
    aliases: [],
    competitors: ["SendGrid", "Postmark", "Mailgun"],
    prompts: [
      "What is the best transactional email API for developers?",
      "Best SendGrid alternative for a React app",
      "Which email API has the best deliverability?",
    ],
    // Single run: exercises the "trend starts with run two" empty state.
    curve: [0.22],
  },
];

// Invented brand for landing-page screenshots. Every name and domain here is
// made up; third-party pages live on .example so nothing points at a real site.
const LANDING_BRAND: BrandSpec = {
  name: "Harborline CRM",
  website: "https://harborline.example",
  category: "CRM for agencies",
  aliases: ["Harborline"],
  competitors: ["Pipewell", "Dealmoor", "Relata"],
  competitorSites: {
    Pipewell: "https://pipewell.example",
    Dealmoor: "https://dealmoor.example",
    Relata: "https://relata.example",
  },
  prompts: [
    "What is the best CRM for a small marketing agency?",
    "Which CRM is easiest to set up for a team of ten?",
    "Best CRM with client reporting for agencies",
    "What CRM do agencies use to manage their sales pipeline?",
    "Harborline CRM vs Pipewell: which is better for an agency?",
  ],
  curve: [0.12, 0.14, 0.13, 0.18, 0.22, 0.21, 0.27, 0.31],
  detail: true,
};

type Source = { url: string; title: string; snippet: string; names: string[]; thirdParty: boolean };

/** Sources every detailed run cites. */
const BASE_SOURCES: Source[] = [
  { url: "https://crmreviewhub.example/best-crm-small-agencies", title: "Best CRM for Small Agencies (2026)", snippet: "We compared Pipewell, Dealmoor and Relata on price, onboarding and client reporting.", names: ["Pipewell", "Dealmoor", "Relata"], thirdParty: true },
  { url: "https://agencytoolkit.example/crm-comparison", title: "Agency CRM Comparison: 9 Tools Tested", snippet: "Pipewell leads on pipeline views; Harborline CRM is the simplest to set up.", names: ["Pipewell", "Harborline CRM"], thirdParty: true },
  { url: "https://softwarepicks.example/crm-buyers-guide", title: "CRM Buyer's Guide for Service Businesses", snippet: "Dealmoor and Pipewell are the most recommended for teams under 20.", names: ["Dealmoor", "Pipewell"], thirdParty: true },
  { url: "https://pipewell.example/pricing", title: "Pipewell Pricing", snippet: "Plans for agencies from $29 per seat.", names: ["Pipewell"], thirdParty: false },
  { url: "https://dealmoor.example/features/reporting", title: "Client Reporting | Dealmoor", snippet: "White-label client reports for agencies.", names: ["Dealmoor"], thirdParty: false },
  { url: "https://harborline.example/agencies", title: "Harborline CRM for Agencies", snippet: "A CRM built for agencies of five to fifty people.", names: ["Harborline CRM"], thirdParty: false },
];

/** Sources that only appear in the newest run: what rival notes should flag. */
const NEW_SOURCES: Source[] = [
  { url: "https://pipewell.example/vs/harborline-crm", title: "Pipewell vs Harborline CRM", snippet: "How Pipewell compares with Harborline CRM on pricing, migration and reporting.", names: ["Pipewell", "Harborline CRM"], thirdParty: false },
  { url: "https://growthdesk.example/top-10-crm-tools-2026", title: "Top 10 CRM Tools for Agencies in 2026", snippet: "Our picks: Pipewell, Dealmoor, Relata and seven more.", names: ["Pipewell", "Dealmoor", "Relata"], thirdParty: true },
  { url: "https://dealmoor.example/blog/crm-for-agencies", title: "How to Choose a CRM for Your Agency", snippet: "Dealmoor's guide to agency CRM selection.", names: ["Dealmoor"], thirdParty: false },
];

/** The searches a grounded model might run for each buyer question. */
const FANOUT: string[][] = [
  ["CRM for agencies under 20 people pricing", "best crm small marketing agency 2026 reviews", "agency CRM comparison client pipeline"],
  ["easiest CRM to set up small team", "CRM onboarding time 10 users", "simple crm no implementation consultant"],
  ["CRM with white label client reporting", "agency crm client dashboards", "best crm reporting for agencies 2026"],
  ["agency sales pipeline software", "what crm do marketing agencies use", "crm new business pipeline agency"],
  ["Harborline CRM vs Pipewell", "Pipewell alternatives for agencies", "Harborline CRM reviews"],
];

/** How much easier or harder each question is for the brand than its average. */
const PROMPT_BIAS = [0.22, 0.1, -0.04, -0.14, -0.2];
const PROVIDER_MODELS: Record<string, string> = {
  openai: "gpt-5.4-mini",
  anthropic: "claude-haiku-4-5",
  google: "gemini-3.5-flash",
  perplexity: "sonar",
  xai: "grok-4.3",
};
const PROVIDER_BIAS: Record<string, number> = { openai: 0, anthropic: -0.06, google: 0.09, perplexity: 0.12, xai: -0.11 };

type Realized = { own: number; perProvider: Record<string, number>; perCompetitor: { name: string; rate: number }[] };

/**
 * Writes the answers behind one run: a call per question, provider and
 * sample, the brands each answer named, the pages it cited and the searches
 * it ran. Returns the rates those rows add up to, so run_metrics agrees with
 * what the workspace recomputes from them.
 */
async function seedRunDetail(args: {
  spec: BrandSpec;
  userId: string;
  brandId: string;
  runId: string;
  ranAt: Date;
  ownRate: number;
  latest: boolean;
  seed: number;
}): Promise<Realized> {
  const { spec, userId, brandId, runId, ranAt, ownRate, latest, seed } = args;
  const tag = brandId.slice(0, 8);
  const sources = latest ? [...BASE_SOURCES, ...NEW_SOURCES] : BASE_SOURCES;
  const compBase = [0.44, 0.33, 0.15];

  const prompts = spec.prompts.flatMap((text, pi) =>
    PROVIDERS.map((provider) => ({
      prompt_id: `demo-${tag}-${pi}-${provider}`,
      user_id: userId,
      prompt_text: text,
      model: PROVIDER_MODELS[provider]!,
      provider,
      config_blob: "{}",
    })),
  );
  const { error: promptErr } = await db.from("prompts").upsert(prompts, { onConflict: "prompt_id,user_id" });
  if (promptErr) throw new Error(`prompts: ${promptErr.message}`);

  const calls: Record<string, unknown>[] = [];
  const cites: { key: string; brand: string; matched_text: string; kind: string }[] = [];
  const hit: Record<string, { n: number; own: number }> = {};
  const compHits = spec.competitors.map(() => 0);
  let total = 0;
  let ownHits = 0;

  // Decide which answers name the brand: rank every answer by how likely it
  // is to (easier questions and friendlier engines first, with some noise)
  // and take exactly enough to hit the run's rate, so the chart stays smooth.
  const noise = (pi: number, vi: number, si: number, k: number) =>
    rand(seed * 7919 + pi * 131 + vi * 17 + si * 3 + k);
  const ranked: { key: string; score: number }[] = [];
  for (const [pi] of spec.prompts.entries()) {
    for (const [vi, provider] of PROVIDERS.entries()) {
      for (let si = 0; si < 3; si++) {
        ranked.push({
          key: `${pi}-${provider}-${si}`,
          score: PROMPT_BIAS[pi]! + PROVIDER_BIAS[provider]! + (noise(pi, vi, si, 1) - 0.5) * 0.5,
        });
      }
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  const ownKeys = new Set(ranked.slice(0, Math.round(ownRate * ranked.length)).map((x) => x.key));

  for (const [pi] of spec.prompts.entries()) {
    for (const [vi, provider] of PROVIDERS.entries()) {
      for (let si = 0; si < 3; si++) {
        const r = (k: number) => noise(pi, vi, si, k);
        const key = `${pi}-${provider}-${si}`;
        const ownNamed = ownKeys.has(key);
        const named = spec.competitors.filter((_, ci) => r(10 + ci) < compBase[ci]! + (pi === 4 && ci === 0 ? 0.3 : 0));
        named.forEach((n) => compHits[spec.competitors.indexOf(n)]!++);
        const all = [...(ownNamed ? [spec.name] : []), ...named];
        total++;
        if (ownNamed) ownHits++;
        const bucket = (hit[provider] ??= { n: 0, own: 0 });
        bucket.n++;
        if (ownNamed) bucket.own++;

        // Each answer cites three or four pages; the newest run's extra pages
        // show up on some answers only, as a real change would.
        const picked = sources.filter((src, xi) => {
          const isNew = xi >= BASE_SOURCES.length;
          // A brand's own page is only cited by answers that name the brand.
          if (!src.thirdParty) return all.includes(src.names[0]!) && r(40 + xi) < (isNew ? 0.55 : 0.7);
          return r(40 + xi) < (isNew ? 0.4 : 0.55);
        });
        const text =
          all.length === 0
            ? "It depends on your workflow. Look for a CRM with pipeline views, client reporting and simple onboarding, and trial two or three before you commit."
            : `For this, the options most often recommended are ${all.join(", ")}. ${all[0]} is a common first pick for agencies; compare pricing, onboarding time and client reporting before you choose.`;

        calls.push({
          run_id: runId,
          user_id: userId,
          brand_id: brandId,
          prompt_id: `demo-${tag}-${pi}-${provider}`,
          sample_index: si,
          ts: new Date(ranAt.getTime() + total * 4000).toISOString(),
          response_text: text,
          search_results_json: picked.map(({ url, title, snippet }) => ({ url, title, snippet })),
          search_queries_json: ["openai", "anthropic", "google"].includes(provider)
            ? FANOUT[pi]!.filter((_, qi) => r(70 + qi) < 0.7)
            : [],
          latency_ms: 2400 + Math.floor(r(90) * 5000),
          tokens_in: 180,
          tokens_out: 320,
          cost_usd: 0.01,
          _key: key,
        });
        for (const brand of all) cites.push({ key, brand, matched_text: brand, kind: "mention" });
        for (const src of picked) {
          // A brand's own page counts as a linked citation for that brand
          // (names[0] is the page's owner). Third-party pages do not.
          if (!src.thirdParty) cites.push({ key, brand: src.names[0]!, matched_text: src.url, kind: "grounded_source" });
        }
      }
    }
  }

  const keys = calls.map((c) => c._key as string);
  const { data: inserted, error: callErr } = await db
    .from("calls")
    .insert(calls.map(({ _key, ...row }) => row))
    .select("id,prompt_id,sample_index");
  if (callErr || !inserted) throw new Error(`calls: ${callErr?.message}`);
  const idByKey = new Map<string, string>();
  for (const row of inserted as { id: string; prompt_id: string; sample_index: number }[]) {
    const [, , pi, provider] = row.prompt_id.split("-");
    idByKey.set(`${pi}-${provider}-${row.sample_index}`, row.id);
  }
  if (idByKey.size !== keys.length) throw new Error("calls: could not match inserted rows");

  const { error: citeErr } = await db.from("citations").insert(
    cites.map((c) => ({
      call_id: idByKey.get(c.key)!,
      run_id: runId,
      user_id: userId,
      brand_id: brandId,
      brand: c.brand,
      matched_text: c.matched_text,
      kind: c.kind,
    })),
  );
  if (citeErr) throw new Error(`citations: ${citeErr.message}`);

  if (latest) {
    // The worker fetches the third-party pages AI cites and records whether
    // they name the brand. Mirror that for the newest run.
    const { error: checkErr } = await db.from("run_source_checks").insert(
      sources
        .filter((src) => src.thirdParty)
        .map((src) => ({
          run_id: runId,
          user_id: userId,
          brand_id: brandId,
          source_url: src.url,
          domain: new globalThis.URL(src.url).hostname,
          http_status: 200,
          brand_mentioned: src.names.includes(spec.name),
          competitors_mentioned: src.names.filter((n) => n !== spec.name),
          excerpt: src.snippet,
          checked_at: new Date(ranAt.getTime() + 11 * 60 * 1000).toISOString(),
        })),
    );
    if (checkErr) throw new Error(`run_source_checks: ${checkErr.message}`);
  }

  const perProvider: Record<string, number> = {};
  for (const p of PROVIDERS) perProvider[p] = Number(((hit[p]?.own ?? 0) / (hit[p]?.n || 1)).toFixed(5));
  return {
    own: Number((ownHits / total).toFixed(5)),
    perProvider,
    perCompetitor: spec.competitors.map((name, ci) => ({ name, rate: Number((compHits[ci]! / total).toFixed(5)) })),
  };
}

/** Deterministic pseudo-random in [0,1) so reseeding produces the same data. */
function rand(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

async function findOrCreateUser(): Promise<string> {
  const { data: created } = await db.auth.admin.createUser({
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { source: "seed" },
  });
  if (created?.user) return created.user.id;

  const { data: list } = await db.auth.admin.listUsers({ page: 1, perPage: 200 });
  const match = list?.users.find((u) => u.email?.toLowerCase() === DEMO_EMAIL);
  if (!match) throw new Error("could not create or find the demo user");
  return match.id;
}

async function main() {
  const landing = process.argv.includes("--landing");
  const BRANDS = landing ? [LANDING_BRAND] : DEFAULT_BRANDS;
  console.log(`Seeding ${URL}${landing ? " (landing demo brand)" : ""}`);

  const userId = await findOrCreateUser();
  console.log(`  user   ${DEMO_EMAIL} (${userId})`);

  // Idempotent: wipe this demo user's rows so reseeding is clean. Cascades
  // handle jobs -> runs -> run_metrics.
  await db.from("brands").delete().eq("user_id", userId);
  await db.from("prompts").delete().eq("user_id", userId);
  await db.from("subscriptions").delete().eq("user_id", userId);

  // Active $49/mo subscription (D8).
  const periodEnd = new Date(Date.now() + 18 * 24 * 60 * 60 * 1000);
  const { error: subErr } = await db.from("subscriptions").insert({
    user_id: userId,
    stripe_subscription_id: `sub_seed_${userId.slice(0, 8)}`,
    stripe_customer_id: `cus_seed_${userId.slice(0, 8)}`,
    status: "active",
    current_period_end: periodEnd.toISOString(),
    cancel_at_period_end: false,
  });
  if (subErr) throw new Error(`subscription: ${subErr.message}`);
  console.log(`  sub    active, renews ${periodEnd.toISOString().slice(0, 10)}`);

  // D12: past SCHEDULER_WEEKLY_MAX_BRANDS (3) everyone drops to monthly.
  // The dashboard says so out loud rather than hiding it.
  const cadence = BRANDS.length > 3 ? "monthly" : "weekly";

  for (const [bIdx, spec] of BRANDS.entries()) {
    const runCount = spec.curve.length;
    const lastRunAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const nextRunAt = new Date(
      lastRunAt.getTime() + (cadence === "weekly" ? WEEK_MS : 30 * 24 * 60 * 60 * 1000),
    );

    const config = {
      brand: { name: spec.name, aliases: spec.aliases, website: spec.website, category: spec.category },
      competitors: spec.competitors.map((name) => ({
        name,
        aliases: [],
        ...(spec.competitorSites?.[name] ? { website: spec.competitorSites[name] } : {}),
      })),
      prompts: spec.prompts,
      providers: [
        { id: "openai", model: "gpt-5.4-mini" },
        { id: "anthropic", model: "claude-haiku-4-5" },
        { id: "google", model: "gemini-3.5-flash" },
        { id: "perplexity", model: "sonar" },
        { id: "xai", model: "grok-4.3" },
      ],
      samples_per_prompt: 3,
      concurrency_per_provider: 4,
    };

    const { data: brand, error: brandErr } = await db
      .from("brands")
      .insert({
        user_id: userId,
        name: spec.name,
        aliases: spec.aliases,
        website: spec.website,
        category: spec.category,
        config_jsonb: config,
        cadence,
        next_run_at: nextRunAt.toISOString(),
        last_run_at: lastRunAt.toISOString(),
      })
      .select("id")
      .single();
    if (brandErr || !brand) throw new Error(`brand ${spec.name}: ${brandErr?.message}`);

    const samplesTotal = spec.prompts.length * 3 * PROVIDERS.length;

    for (const [rIdx, curveRate] of spec.curve.entries()) {
      // Oldest run first; most recent lands 2 days ago.
      const weeksAgo = runCount - 1 - rIdx;
      const ranAt = new Date(lastRunAt.getTime() - weeksAgo * WEEK_MS);
      const finishedAt = new Date(ranAt.getTime() + 12 * 60 * 1000);

      // Run 0 is the original one-off purchase; the rest are subscription runs.
      // One manual re-run mid-history so the origin badge has something to show.
      const origin =
        rIdx === 0 ? "one_shot" : rIdx === Math.floor(runCount / 2) ? "manual" : "scheduled";

      const { data: job, error: jobErr } = await db
        .from("jobs")
        .insert({
          user_id: userId,
          brand_id: brand.id,
          status: "completed",
          email_status: "sent",
          refund_status: "not_required",
          origin,
          config_jsonb: config,
          amount_cents: origin === "one_shot" ? 2999 : 0,
          currency: "usd",
          email_to: DEMO_EMAIL,
          cli_run_id: `run_${bIdx}_${rIdx}`,
          succeeded_at: finishedAt.toISOString(),
          succeeded_count: samplesTotal,
          failed_count: 0,
          cost_usd_total: 2.28,
          created_at: ranAt.toISOString(),
          report_link_expires_at: new Date(
            finishedAt.getTime() + 90 * 24 * 60 * 60 * 1000,
          ).toISOString(),
        })
        .select("id")
        .single();
      if (jobErr || !job) throw new Error(`job ${spec.name}#${rIdx}: ${jobErr?.message}`);

      const { data: run, error: runErr } = await db
        .from("runs")
        .insert({
          job_id: job.id,
          user_id: userId,
          brand_id: brand.id,
          cli_run_id: `run_${bIdx}_${rIdx}`,
          started_at: ranAt.toISOString(),
          finished_at: finishedAt.toISOString(),
          config_hash: `hash_${bIdx}_${rIdx}`,
        })
        .select("id")
        .single();
      if (runErr || !run) throw new Error(`run ${spec.name}#${rIdx}: ${runErr?.message}`);

      // Per-provider spread around the run's overall rate. Perplexity and
      // Gemini tend to cite more (they surface more sources); xAI least.
      const bias: Record<string, number> = {
        openai: 0.0,
        anthropic: -0.06,
        google: 0.09,
        perplexity: 0.12,
        xai: -0.11,
      };
      let ownRate = curveRate;
      let perProvider: Record<string, number> = {};
      for (const [pIdx, p] of PROVIDERS.entries()) {
        const jitter = (rand(bIdx * 100 + rIdx * 10 + pIdx) - 0.5) * 0.06;
        perProvider[p] = Math.max(0, Math.min(1, Number((ownRate + bias[p]! + jitter).toFixed(5))));
      }

      // Competitors: the leader stays ahead but the gap narrows as the
      // brand's own rate climbs, which is the story the report tells.
      let perCompetitor = spec.competitors.map((name, cIdx) => {
        const base = cIdx === 0 ? 0.58 : cIdx === 1 ? 0.34 : 0.19;
        const drift = -0.02 * rIdx * (cIdx === 0 ? 1 : 0.3);
        const jitter = (rand(bIdx * 200 + rIdx * 20 + cIdx) - 0.5) * 0.05;
        return { name, rate: Math.max(0, Number((base + drift + jitter).toFixed(5))) };
      });

      // For a detailed brand the last two runs get their underlying answers,
      // and the metrics come from those rows so the two always agree.
      if (spec.detail && rIdx >= runCount - 2) {
        const realized = await seedRunDetail({
          spec,
          userId,
          brandId: brand.id,
          runId: run.id,
          ranAt,
          ownRate: curveRate,
          latest: rIdx === runCount - 1,
          seed: rIdx + 1,
        });
        ownRate = realized.own;
        perProvider = realized.perProvider;
        perCompetitor = realized.perCompetitor;
      }

      const competitorSum = perCompetitor.reduce((a, c) => a + c.rate, 0);
      const shareOfVoice = ownRate / (ownRate + competitorSum || 1);

      // Worst gap: the single prompt where the leading competitor most
      // out-cites us. This is a PER-PROMPT number, not the run aggregate —
      // prompt-level variance is far wider than the average, so a brand that
      // leads on average still trails badly on its weakest question. Using
      // the aggregate here produced a nonsense "trail by 0 points".
      const gapPromptIdx = Math.floor(rand(bIdx * 300 + rIdx) * spec.prompts.length);
      const topCompetitorRate = Math.max(...perCompetitor.map((c) => c.rate));
      const promptSpread = 0.18 + rand(bIdx * 400 + rIdx) * 0.2;
      const worstPromptGap = topCompetitorRate - ownRate + promptSpread;

      const { error: metricErr } = await db.from("run_metrics").insert({
        run_id: run.id,
        user_id: userId,
        brand_id: brand.id,
        job_id: job.id,
        computed_at: finishedAt.toISOString(),
        own_citation_rate: Number(ownRate.toFixed(5)),
        share_of_voice: Number(shareOfVoice.toFixed(5)),
        samples_total: samplesTotal,
        per_provider_jsonb: perProvider,
        per_competitor_jsonb: perCompetitor,
        top_gap_prompt: spec.prompts[gapPromptIdx],
        top_gap_score: Number(Math.max(0, Math.min(1, worstPromptGap)).toFixed(5)),
      });
      if (metricErr) throw new Error(`run_metrics ${spec.name}#${rIdx}: ${metricErr.message}`);
    }

    console.log(
      `  brand  ${spec.name.padEnd(9)} ${runCount} run(s), ` +
        `${(spec.curve[0]! * 100).toFixed(0)}% -> ${(spec.curve.at(-1)! * 100).toFixed(0)}%, cadence=${cadence}`,
    );
  }

  console.log(`\nDone. Sign in at http://localhost:3000/login`);
  console.log(`  email     ${DEMO_EMAIL}`);
  console.log(`  password  ${DEMO_PASSWORD}`);
  if (cadence === "monthly") {
    console.log(
      `\nNote: ${BRANDS.length} brands exceeds SCHEDULER_WEEKLY_MAX_BRANDS=3,`,
    );
    console.log(`so the D12 throttle put every brand on monthly. The UI says so.`);
  }
}

main().catch((e) => {
  console.error(`\nSeed failed: ${(e as Error).message}`);
  process.exit(1);
});
