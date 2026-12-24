import type { CallRow, CitationRow, PromptRow, RunRow } from "./db";
import type { CitationRate, GapRow } from "./gap";
import {
  buildActionPlan,
  buildQuestionSummaries,
  computeHeadlineMetrics,
  discoverUntrackedBrands,
  extractSourceAnatomy,
  parseSearchQueries,
  parseSearchResults,
  resolveSourceDomain,
  type CrawlFindingBrief,
  type SourceAnatomy,
  type SourcePageCheck,
} from "./insights";

export type HtmlReportArgs = {
  brand_name: string;
  competitor_names: string[];
  /** Competitor aliases and websites, used to recognise their domains among sources. */
  competitor_aliases?: string[];
  competitor_websites?: string[];
  rates: CitationRate[];
  gaps: GapRow[];
  calls: CallRow[];
  citations: CitationRow[];
  runs: RunRow[];
  since_iso: string;
  generated_at: string;
  project_version: string;
  rolling_window_label?: string;
  brand_website?: string;
  prompts?: PromptRow[];
  configured_models?: Array<{ provider: string; model: string }>;
  expected_calls?: number;
  failed_calls?: number;
  crawl_findings?: CrawlFindingBrief[];
  source_checks?: SourcePageCheck[];
  /** The brand's own page URLs (from its sitemap), so actions can point at an existing page. */
  own_pages?: string[];
};

type HistoryPoint = {
  run_id: string;
  label: string;
  rates: Map<string, number>;
};

const REPO_URL = "https://github.com/foodaka/openllmrank";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

const INFO_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>';

export function infoTip(text: string, align: "center" | "right" = "center"): string {
  const alignAttr = align === "right" ? ' data-align="right"' : "";
  return `<span class="info-wrap"${alignAttr}><button type="button" class="info" aria-label="${escapeHtml(text)}">${INFO_ICON_SVG}</button><span class="info-tip" aria-hidden="true">${escapeHtml(text)}</span></span>`;
}

export function gapColor(value: number): string {
  if (value >= 0.5) return "#9f3a21";
  if (value >= 0.25) return "#b86b2b";
  if (value > 0) return "#c99544";
  return "#476f53";
}

export function sparklinePath(values: number[], width = 160, height = 34, pad = 2): string {
  if (values.length === 0) return "";
  if (values.length === 1) {
    const y = height - pad - values[0]! * (height - pad * 2);
    return `M ${pad} ${round(y)} L ${width - pad} ${round(y)}`;
  }
  const step = (width - pad * 2) / (values.length - 1);
  return values
    .map((v, i) => {
      const x = pad + i * step;
      const y = height - pad - v * (height - pad * 2);
      return `${i === 0 ? "M" : "L"} ${round(x)} ${round(y)}`;
    })
    .join(" ");
}

export function renderHtmlReport(args: HtmlReportArgs): string {
  const brandRateRows = args.rates.filter((r) => r.brand === args.brand_name);
  const prompts = args.prompts ?? inferPromptsFromRates(args.rates);
  const headline = computeHeadlineMetrics({
    calls: args.calls,
    citations: args.citations,
    prompts,
    brandName: args.brand_name,
    competitorNames: args.competitor_names,
  });
  // Unified metric: Answer Citation Rate across all successful samples (matches
  // dashboard run_metrics.own_citation_rate and provider averages). Falls back
  // to rate average when calls are omitted in minimal unit-test fixtures.
  const visibility = headline.samplesTotal > 0
    ? headline.answerCitationRate
    : computeVisibility(brandRateRows);
  const sourceAnatomy = extractSourceAnatomy({
    calls: args.calls,
    citations: args.citations,
    prompts,
    brandName: args.brand_name,
    brandWebsite: args.brand_website,
    competitorNames: args.competitor_names,
    competitorAliases: args.competitor_aliases,
    competitorWebsites: args.competitor_websites,
    sourceChecks: args.source_checks,
  });
  const questionSummaries = buildQuestionSummaries({
    calls: args.calls,
    citations: args.citations,
    prompts,
    rates: args.rates,
    brandName: args.brand_name,
    brandWebsite: args.brand_website,
    competitorNames: args.competitor_names,
    competitorAliases: args.competitor_aliases,
    competitorWebsites: args.competitor_websites,
  });
  const untrackedBrands = discoverUntrackedBrands({
    calls: args.calls,
    prompts,
    brandName: args.brand_name,
    competitors: args.competitor_names.map((name) => ({ name })),
  });
  const history = computeHistory(args);
  const trend = computeVisibilityTrend(args);
  const losing = args.gaps.filter((g) => g.gap_score > 0);
  const winning = args.gaps.filter((g) => g.gap_score <= 0 && g.brand_rate > 0);
  const unseen = args.gaps.filter((g) => g.brand_rate === 0 && g.gap_score <= 0);
  const topCompetitors = topCompetitorNames(args.rates, args.competitor_names);
  const successfulSamples = args.calls.filter((call) => call.error_code === null).length;
  const failedSamples = args.failed_calls ?? args.calls.filter((call) => call.error_code !== null).length;
  const expectedSamples = args.expected_calls ?? successfulSamples + failedSamples;
  const coverage = expectedSamples > 0 ? successfulSamples / expectedSamples : 0;
  const dateRange = formatDateRange(args.calls, args.since_iso);
  const providerChart = renderProviderChart(args.rates, args.brand_name, topCompetitors);
  const historyChart = renderHistory(history, [args.brand_name, ...topCompetitors]);
  const noData = successfulSamples === 0;
  const hasSources = sourceAnatomy.totalUrls > 0;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(args.brand_name)} AI visibility report</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=DM+Sans:wght@400;500;600;700&display=swap">
<style>
:root{--paper:#fbf8f0;--ink:#241f19;--muted:#756c60;--line:#e3d8c6;--soft:#f2eadc;--accent:#376b5b;--accent-2:#b86b2b;--win:#476f53;--loss:#9f3a21}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:"DM Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;line-height:1.48}.wrap{max-width:1120px;margin:0 auto;padding:48px 28px 36px}header{display:grid;grid-template-columns:1.3fr .7fr;gap:28px;border-bottom:1px solid var(--line);padding-bottom:30px}.kicker{font-size:12px;text-transform:uppercase;letter-spacing:.11em;color:var(--accent);font-weight:700}.brand{font-family:"Fraunces",Georgia,"Times New Roman",serif;font-size:54px;line-height:.98;margin:10px 0 16px;font-weight:500}.sub{color:var(--muted);max-width:670px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:12px}.meta div,.panel{background:rgba(255,255,255,.38);border:1px solid var(--line);border-radius:7px}.meta div{padding:13px}.label{font-size:12px;color:var(--muted);display:block}.value{font-weight:700}.info-wrap{position:relative;display:inline-block;width:15px;height:15px;margin-left:5px;vertical-align:middle;line-height:0}.info{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:inline-flex;width:44px;height:44px;background:transparent;color:var(--muted);align-items:center;justify-content:center;cursor:help;padding:0;border:0;border-radius:50%;transition:color .12s}.info svg{width:15px;height:15px;display:block}.info:hover,.info:focus-visible{color:var(--accent)}.info-tip{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(100% + 8px);background:var(--ink);color:#fbf8f0;font:400 12px/1.42 "DM Sans",sans-serif;padding:9px 11px;border-radius:5px;width:240px;text-align:left;letter-spacing:0;text-transform:none;opacity:0;pointer-events:none;transition:opacity .12s;z-index:10;white-space:normal}.info-tip::after{content:"";position:absolute;left:50%;top:100%;transform:translateX(-50%);border:5px solid transparent;border-top-color:var(--ink)}.info-wrap[data-align="right"] .info-tip{left:auto;right:-6px;transform:none}.info-wrap[data-align="right"] .info-tip::after{left:auto;right:10px;transform:none}.info-wrap:hover .info-tip,.info-wrap:focus-within .info-tip{opacity:1}.hero{display:grid;grid-template-columns:.9fr 1.1fr;gap:26px;padding:34px 0}.score{border-left:6px solid var(--accent);padding:4px 0 6px 24px}.score strong{font-family:"Fraunces",Georgia,"Times New Roman",serif;font-size:96px;line-height:.88;font-weight:500}.trend{display:inline-flex;gap:7px;align-items:center;margin-top:12px;color:var(--muted)}.trend b{color:var(--accent)}.panel{padding:22px}.panel h2,.section h2{font-family:"Fraunces",Georgia,"Times New Roman",serif;font-weight:500;font-size:28px;margin:0 0 16px}.section{padding:28px 0;border-top:1px solid var(--line)}table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.07em;border-bottom:1px solid var(--line);padding:11px 10px}td{padding:13px 10px;border-bottom:1px solid var(--line);vertical-align:top}.provider{font-weight:700;text-transform:capitalize}.prompt{max-width:430px}.rate{font-variant-numeric:tabular-nums}.bar{height:9px;background:var(--soft);border-radius:999px;overflow:hidden;min-width:92px}.bar span{display:block;height:100%;border-radius:999px}.gapcell{display:grid;grid-template-columns:48px 1fr;gap:10px;align-items:center}.response{margin-top:10px;color:var(--muted);font-size:13px;background:#fffaf1;border:1px solid var(--line);border-radius:6px;padding:12px;max-width:720px}.mark-brand{background:#dbe7de;color:#183f33;border-radius:3px;padding:0 2px}.mark-competitor{background:#f0dcc6;color:#6f351c;border-radius:3px;padding:0 2px}.two{display:grid;grid-template-columns:1fr 1fr;gap:22px}.chart-row{display:grid;grid-template-columns:110px 1fr 46px;gap:12px;align-items:center;margin:12px 0}.chart-track{height:12px;background:var(--soft);border-radius:999px;overflow:hidden}.chart-track span{display:block;height:100%;background:var(--accent);border-radius:999px}.select{border:1px solid var(--line);background:#fffaf1;border-radius:6px;padding:8px 10px;color:var(--ink);margin-bottom:10px}.spark{width:100%;height:42px}.spark path{fill:none;stroke:var(--accent);stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}.muted{color:var(--muted)}footer{display:flex;justify-content:space-between;gap:20px;color:var(--muted);font-size:13px;border-top:1px solid var(--line);padding-top:22px}a{color:var(--accent);text-decoration:none}a:focus-visible,.info:focus-visible,.select:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}@media (max-width:820px){.wrap{padding:32px 18px}header,.hero,.two{grid-template-columns:1fr}.brand{font-size:42px}.score strong{font-size:76px}.meta{grid-template-columns:1fr}table{font-size:13px}.prompt{max-width:none}footer{display:block}}
.response{line-height:1.58;padding:14px}
.response p{margin:0 0 10px}
.response p:last-child{margin-bottom:0}
.response ol{margin:0 0 10px 20px;padding:0}
.response li{margin:0 0 8px}
.response strong,.response-heading{color:var(--ink)}
.response-heading{font-weight:700}
.coverage-warning{margin:0 0 28px;padding:14px 16px;border-left:4px solid var(--accent-2);background:var(--soft);color:var(--ink)}.actions{display:grid}.action{display:grid;grid-template-columns:120px minmax(0,1fr);column-gap:24px;padding:20px 0;border-top:1px solid var(--line)}.action:last-child{border-bottom:1px solid var(--line)}.action-rank{grid-row:1/span 4;color:var(--accent);font-size:12px;font-weight:700;letter-spacing:.09em;text-transform:uppercase}.action>:not(.action-rank){grid-column:2}.action h3{font-family:"Fraunces",Georgia,"Times New Roman",serif;font-size:24px;line-height:1.15;margin:0 0 10px;font-weight:500}.action p{font-size:16px;line-height:1.55;margin:0 0 10px}.methodology{display:grid;grid-template-columns:1fr 1fr;gap:22px}.methodology p{margin:0 0 12px}.methodology ul{margin:0;padding-left:18px}.methodology li{margin:0 0 7px}@media (max-width:820px){.action{grid-template-columns:1fr;gap:8px}.action-rank{grid-row:auto}.action>:not(.action-rank){grid-column:1}.methodology{grid-template-columns:1fr}}

.evidence-filters:not([hidden]){display:flex;gap:16px;align-items:end;padding:0 0 24px}.evidence-filters label{display:grid;gap:8px;font-size:14px;font-weight:500}.evidence-filters label:first-child{flex:1}.evidence-filters input,.evidence-filters select{width:100%;min-height:44px;font:inherit;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:7px;padding:10px 12px}.evidence-filters input:focus-visible,.evidence-filters select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.evidence-filters p{font-size:14px;color:var(--muted);white-space:nowrap;margin:0 0 12px}.evidence-empty{padding:24px 0;color:var(--muted)}[hidden]{display:none!important}@media(max-width:820px){.evidence-filters:not([hidden]){flex-wrap:wrap}.evidence-filters label:first-child{flex-basis:100%}.evidence-filters label:nth-child(2){flex:1}}
/* Evidence reads at page width, with one scroll surface and native disclosure. */
html{scroll-behavior:smooth;scroll-padding-top:24px}
.report-nav{display:flex;justify-content:space-between;align-items:center;gap:24px;padding:0 0 24px;margin-bottom:36px;border-bottom:1px solid var(--line)}
.report-wordmark{font:500 22px "Fraunces",Georgia,serif;white-space:nowrap}.report-wordmark span{font:400 14px "DM Sans",sans-serif;color:var(--muted)}
.report-nav>div{display:flex;gap:24px;flex-wrap:wrap}.report-nav a{display:inline-flex;align-items:center;min-height:44px;font-size:14px}.report-nav .report-wordmark{font-size:22px;gap:8px}
.brand{overflow-wrap:anywhere}.meta{align-content:start}.meta div{background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:12px 0}.label{font-size:14px}.value{font-size:20px;font-variant-numeric:tabular-nums}.score{border-left:0;padding-left:0}.score strong{display:block;margin-top:16px}.hero>.panel{background:transparent;border:0;border-radius:0;padding:0 0 0 28px;border-left:1px solid var(--line)}
.section{padding:36px 0}.section-intro{max-width:720px;color:var(--muted);font-size:16px;margin:-4px 0 24px}.section h2{scroll-margin-top:24px}.evidence-columns,.evidence-summary{display:grid;grid-template-columns:minmax(0,1fr) 120px 164px 104px;gap:24px;align-items:start}
.evidence-columns{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);padding:12px 20px;border-bottom:1px solid var(--line)}
.evidence-row{border-bottom:1px solid var(--line)}.evidence-summary{padding:24px 20px;list-style:none;transition:background 120ms ease}.evidence-summary::-webkit-details-marker{display:none}details>.evidence-summary{cursor:pointer}details>.evidence-summary:hover,details[open]>.evidence-summary{background:var(--soft)}.evidence-summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.evidence-question{display:grid;gap:8px;min-width:0}.provider{font-size:12px;color:var(--accent);letter-spacing:.04em;text-transform:none}.question-text{font-size:16px;font-weight:500;line-height:1.5;overflow-wrap:anywhere}.evidence-toggle{display:flex;align-items:center;gap:8px;color:var(--accent);font-size:14px;min-height:24px}.disclosure-arrow{font-size:18px}.when-open,details[open] .when-closed{display:none}details[open] .when-open{display:inline}details[open] .disclosure-arrow{transform:rotate(180deg)}
.evidence-metric{display:grid;gap:8px;font-size:14px;padding-top:25px;overflow-wrap:anywhere}.evidence-metric strong{font-size:20px;font-weight:500}.evidence-metric .competitor-rate{font-size:16px;color:var(--muted)}.rate small{font-size:13px;color:var(--muted);font-weight:400}.metric-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.evidence-metric .bar{min-width:0;width:100%;height:6px}
.evidence-body{padding:28px 32px 32px;background:rgba(255,255,255,.38);border-top:1px solid var(--line)}.response-meta{display:flex;gap:16px;align-items:center;justify-content:space-between;margin-bottom:24px}.response-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:13px}.response{margin:0;max-width:76ch;max-height:none;overflow:visible;padding:0;background:none;border:0;border-radius:0;color:var(--ink);font-size:16px;line-height:1.75;overflow-wrap:anywhere}.response p{margin:0 0 16px}.response ol,.response ul{margin:0 0 20px;padding-left:24px}.response li{padding-left:4px;margin-bottom:12px}.response a{text-decoration:underline;text-underline-offset:3px}.response a:visited{color:var(--accent-2)}.response-heading{font-family:"Fraunces",Georgia,serif;font-size:23px;line-height:1.3;padding-top:12px}.response-note{margin:24px 0 0;padding-top:16px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}
.comparison-label{display:block;color:var(--muted);font-size:14px;margin-bottom:8px}.select{font:inherit;min-height:44px}.chart-key{display:inline-block;width:8px;height:8px;border-radius:50%;margin:0 6px 0 14px;background:var(--accent-2)}.chart-key.own{margin-left:0;background:var(--accent)}footer{font-size:14px}.chart-row{grid-template-columns:minmax(80px,110px) minmax(0,1fr) 46px}
.signal-stats{display:flex;gap:24px;flex-wrap:wrap;margin-top:16px;padding-top:16px;border-top:1px solid var(--line);font-size:14px}.signal-stats strong{display:block;font-family:"Fraunces",Georgia,serif;font-size:24px;font-weight:500;color:var(--ink);font-variant-numeric:tabular-nums}.source-mix{display:flex;height:10px;border-radius:999px;overflow:hidden;gap:2px;margin:0 0 14px}.source-legend{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;color:var(--muted);margin-bottom:20px}.tag{display:inline-block;font-size:12px;font-weight:600;padding:2px 8px;border-radius:3px;background:var(--soft);color:var(--muted)}.tag-loss{background:rgba(159,58,33,.12);color:var(--loss)}.tag-win{background:rgba(71,111,83,.13);color:var(--win)}.tag-warn{background:rgba(184,107,43,.14);color:#8c4c19}.tag-accent{background:rgba(55,107,91,.12);color:var(--accent)}.call-sources{margin:20px 0 0;padding-top:16px;border-top:1px solid var(--line)}.call-sources ul{margin:8px 0 0;padding-left:18px;font-size:14px}.call-sources li{margin:0 0 6px}.untracked-box{margin-top:16px;padding:14px 16px;background:var(--soft);border:1px solid var(--line);border-radius:7px;font-size:14px}
@media(max-width:820px){.report-nav{display:block;margin-bottom:24px}.report-nav>div{gap:8px 20px;margin-top:8px}.report-wordmark span{font-size:13px}.hero>.panel{padding:20px 0 0;border-left:0;border-top:1px solid var(--line)}.meta{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.meta .value{font-size:16px}.meta .label{font-size:12px}.evidence-columns{display:none}.evidence-summary{grid-template-columns:repeat(3,minmax(0,1fr));gap:20px 12px;padding:24px 0}.evidence-question{grid-column:1/-1}.evidence-metric{padding-top:0;font-size:14px}.metric-label{position:static;width:auto;height:auto;overflow:visible;clip-path:none;font-size:12px;color:var(--muted)}.evidence-metric strong{font-size:20px}.evidence-body{padding:24px 16px}.response-meta{display:grid;gap:12px}.response{font-size:16px}.response-heading{font-size:22px}.evidence-row[open]>.evidence-summary{padding-left:12px;padding-right:12px}.section{padding:28px 0}.two>.panel{min-width:0;padding:20px 16px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}
@media print{.report-nav{display:none}.evidence-body{display:block!important}details::details-content{content-visibility:visible!important}.response{max-height:none}.evidence-summary{break-inside:avoid}.evidence-toggle{display:none}}
</style>
</head>
<body>
<main class="wrap">
<nav class="report-nav" aria-label="Report navigation"><a class="report-wordmark" href="#top">openllmrank<span> / Visibility report</span></a><div><a href="#actions">Actions</a>${hasSources ? '<a href="#sources">Sources</a>' : ""}<a href="#gaps">Gap analysis</a><a href="#providers">Providers</a><a href="#methodology">Methodology</a></div></nav>
<header id="top">
<div>
<div class="kicker">Grounded LLM visibility</div>
<h1 class="brand">${escapeHtml(args.brand_name)}</h1>
<p class="sub">${escapeHtml(dateRange)}${args.rolling_window_label ? ` · ${escapeHtml(args.rolling_window_label)}` : ""}. Generated ${escapeHtml(formatDateTime(args.generated_at))}.</p>
</div>
<div class="meta">
<div><span class="label">Runs ${infoTip("One run is a full sweep across all prompts × providers × samples. Typically run weekly.")}</span><span class="value">${args.runs.length}</span></div>
<div><span class="label">Coverage ${infoTip("Successful calls divided by planned calls. Partial provider failures are disclosed here rather than silently omitted.", "right")}</span><span class="value">${formatPercent(coverage)} (${successfulSamples}/${expectedSamples})</span></div>
<div><span class="label">Providers ${infoTip("Distinct AI models queried (e.g. OpenAI, Anthropic).", "right")}</span><span class="value">${new Set(brandRateRows.map((r) => r.provider)).size}</span></div>
</div>
</header>
${failedSamples > 0 ? `<div class="coverage-warning"><strong>Partial data:</strong> ${failedSamples} of ${expectedSamples} planned calls failed. Scores use the ${successfulSamples} successful calls only, so compare this report cautiously.</div>` : ""}
<section class="hero">
<div class="score">
<span class="label">Answer citation rate ${infoTip("Share of successful AI answers where your brand was named in the answer or appeared in a web source the AI read. The panel beside it splits the two. Matches the provider averages and dashboard trend.")}</span>
<strong data-testid="hero-score">${formatPercent(visibility)}</strong>
<div class="trend">${renderTrend(trend)}</div>
</div>
<div class="panel">
<h2>Signal</h2>
<p class="muted">${noData ? "No successful calls in this window yet. Run openllmrank run first." : `${escapeHtml(args.brand_name)} showed up in ${formatPercent(visibility)} of ${successfulSamples} sampled answers: named in the answer itself in ${formatPercent(headline.namedInAnswerRate)}, and only in a web source the AI read in ${formatPercent(headline.sourceOnlyRate)}${hasSources ? `. ${formatPercent(sourceAnatomy.thirdPartyShare)} of retrieved web sources were third-party sites` : ""}. Explore the actions, sources, and questions below.`}</p>
${noData ? "" : `<div class="signal-stats"><div><span class="muted">Named in the answer ${infoTip("The answer text a buyer reads names your brand or links your domain.")}</span><strong>${formatPercent(headline.namedInAnswerRate)}</strong></div><div><span class="muted">Only in sources ${infoTip("Your brand was in a page the AI retrieved, but the answer itself did not name you.")}</span><strong>${formatPercent(headline.sourceOnlyRate)}</strong></div><div><span class="muted">Prompt coverage</span><strong>${headline.promptsCited} / ${headline.promptsTotal || brandRateRows.length}</strong></div><div><span class="muted">Share of voice</span><strong>${formatPercent(headline.shareOfVoice)}</strong></div></div>`}
${untrackedBrands.length > 0 ? `<div class="untracked-box"><span class="kicker">Untracked brands appearing</span><p style="margin:6px 0 0">Detected outside your competitor list: ${untrackedBrands.slice(0, 3).map((b) => `<strong>${escapeHtml(b.name)}</strong> (${formatPercent(b.rate)})`).join(" · ")}.</p></div>` : ""}
</div>
</section>
<section class="section">
<h2 id="actions">Priority actions</h2>
${renderPriorityActions(losing, args, questionSummaries, sourceAnatomy)}
</section>
${hasSources ? `<section class="section">
<h2 id="sources">Sources AI read</h2>
${renderSourceAnatomy(sourceAnatomy, args.brand_name)}
</section>` : ""}
<section class="section">
<h2 id="gaps">Gap analysis</h2>
<p class="section-intro">Where competitors appear more often. A 33-point gap means, for example, a competitor appears in 100% of responses and your brand in 67%. Open a question to read the evidence.</p>
${renderGapTable(losing, args, "No losing rows in this window.")}
</section>
<section class="section">
<h2 id="wins">Where you match or lead</h2>
<p class="section-intro">Questions where your brand appears at least as often as every tracked competitor.</p>
${renderGapTable(winning, args, "No matching or leading results in this window.")}
</section>
${unseen.length ? `<section class="section"><h2 id="unseen">No tracked brands found</h2><p class="section-intro">Neither your brand nor a tracked competitor appeared in these samples. These are not wins; open a response to see what the AI discussed instead.</p>${renderGapTable(unseen, args, "")}</section>` : ""}
<section class="section${history.length > 1 ? " two" : ""}">
<div class="panel">
<h2 id="providers">Provider breakdown</h2>
${providerChart}
</div>
${history.length > 1 ? `<div class="panel">
<h2>Run history</h2>
${historyChart}
</div>` : ""}
</section>
<section class="section">
<h2 id="methodology">Methodology &amp; limits</h2>
${renderMethodology(args, successfulSamples, expectedSamples)}
</section>
<footer>
<span>Generated by <a href="${REPO_URL}">openllmrank v${escapeHtml(args.project_version)}</a></span>
</footer>
</main>
<script>
document.querySelectorAll('[data-evidence-list]').forEach(function(list){var controls=list.querySelector('[data-evidence-filters]');if(!controls)return;controls.hidden=false;var search=controls.querySelector('input');var provider=controls.querySelector('select');var rows=Array.from(list.querySelectorAll('.evidence-row'));function filter(){var query=search.value.trim().toLowerCase();var visible=0;rows.forEach(function(row){var summary=row.querySelector('summary')||row;var matches=(!provider.value||row.dataset.provider===provider.value)&&summary.textContent.toLowerCase().includes(query);row.hidden=!matches;if(matches)visible++;});controls.querySelector('[data-evidence-count]').textContent=visible+' of '+rows.length+' questions';list.querySelector('[data-evidence-empty]').hidden=visible!==0;}search.addEventListener('input',filter);provider.addEventListener('change',filter);});
(function(){var select=document.querySelector("[data-competitor-select]");if(!select)return;function sync(){var v=select.value;document.querySelectorAll("[data-competitor]").forEach(function(el){el.style.display=el.getAttribute("data-competitor")===v?"":"none";});}select.addEventListener("change",sync);sync();})();
</script>
</body>
</html>`;
}

function providerLabel(provider: string): string {
  return ({ openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", google: "Google Gemini", perplexity: "Perplexity", xai: "xAI Grok" } as Record<string, string>)[provider] ?? provider;
}

function renderGapTable(rows: GapRow[], args: HtmlReportArgs, empty: string): string {
  if (rows.length === 0) return `<p class="muted">${escapeHtml(empty)}</p>`;
  const filterId = `filter-${encodeURIComponent(rows[0]!.prompt_id)}`;
  const providers = [...new Set(rows.map(row => row.provider))];
  const filters = rows.length > 5 ? `<div class="evidence-filters" data-evidence-filters hidden><label for="${filterId}">Find a question<input id="${filterId}" type="search" placeholder="Search questions or competitors" data-evidence-search></label><label for="${filterId}-provider">Provider<select id="${filterId}-provider" data-evidence-provider><option value="">All providers</option>${providers.map(provider => `<option value="${escapeHtml(provider)}">${escapeHtml(providerLabel(provider))}</option>`).join("")}</select></label><p data-evidence-count role="status">${rows.length} questions</p></div>` : "";
  return `<div class="evidence-list" data-evidence-list>${filters}<div class="evidence-columns" aria-hidden="true"><span>Provider / buyer question</span><span>Your citation rate</span><span>Top competitor</span><span>Comparison</span></div>${rows
    .map((g) => {
      const best = g.competitors[0];
      const recentCall = findRecentCall(args.calls, args.rates, g);
      const response = recentCall?.response_text ?? null;
      const callQueries = recentCall ? renderCallSearchQueries(recentCall.search_queries_json) : "";
      const callSources = recentCall ? renderCallSources(recentCall.search_results_json) : "";
      const width = Math.min(100, Math.abs(g.gap_score) * 100);
      const points = Math.round(Math.abs(g.gap_score) * 100);
      const comparison = g.gap_score > 0 ? `${points}-point gap` : g.gap_score < 0 ? `${points}-point lead` : g.brand_rate > 0 ? "Tied" : "No mentions";
      const explanation = g.gap_score === 0 ? (g.brand_rate > 0 ? "Your citation rate matches the top tracked competitor." : "Neither your brand nor a tracked competitor was detected.") : `${formatPercent(Math.max(g.brand_rate, best?.rate ?? 0))} minus ${formatPercent(Math.min(g.brand_rate, best?.rate ?? 0))}. Difference in percentage points, calculated before rounding.`;
      const metrics = `<span class="evidence-question"><span class="provider">${escapeHtml(providerLabel(g.provider))}</span><span class="question-text">${escapeHtml(g.prompt_text)}</span><span class="evidence-toggle">${response ? '<span class="when-closed">Read AI response</span><span class="when-open">Hide AI response</span><span class="disclosure-arrow" aria-hidden="true">↓</span>' : 'No response available'}</span></span><span class="evidence-metric"><span class="metric-label">Your citation rate</span><strong class="rate">${formatPercent(g.brand_rate)}</strong></span><span class="evidence-metric"><span class="metric-label">Top competitor</span><span>${best ? escapeHtml(best.name) : "—"}</span>${best ? `<strong class="rate competitor-rate">${formatPercent(best.rate)}</strong>` : ""}</span><span class="evidence-metric"><span class="metric-label">Comparison</span><strong class="rate" style="font-size:14px" title="${escapeHtml(explanation)}">${comparison}</strong>${g.gap_score !== 0 ? `<span class="bar" aria-hidden="true"><span style="width:${round(width)}%;background:${gapColor(g.gap_score)}"></span></span>` : ""}</span>`;
      if (!response) return `<div class="evidence-row evidence-summary" data-provider="${escapeHtml(g.provider)}">${metrics}</div>`;
      return `<details class="evidence-row" data-provider="${escapeHtml(g.provider)}"><summary class="evidence-summary">${metrics}</summary><div class="evidence-body"><div class="response-meta"><span class="kicker">Most recent response · ${escapeHtml(providerLabel(g.provider))}</span><span class="response-legend"><span class="mark-brand">${escapeHtml(args.brand_name)}</span>${best ? `<span class="mark-competitor">${escapeHtml(best.name)}</span>` : ""}</span></div>${callQueries}<div class="response">${renderResponseHtml(response, args.brand_name, best?.name)}</div>${callSources}<p class="response-note">One response is shown. Citation rates above include all successful samples in this reporting window.</p></div></details>`;
    }).join("")}<p class="evidence-empty" data-evidence-empty hidden>No matching questions. Try a different search or choose all providers.</p></div>`;
}

function renderPriorityActions(
  rows: GapRow[],
  args: HtmlReportArgs,
  questionSummaries: ReturnType<typeof buildQuestionSummaries>,
  sourceAnatomy: SourceAnatomy,
): string {
  const plan = buildActionPlan({
    questions: questionSummaries,
    sourceAnatomy,
    brandName: args.brand_name,
    brandWebsite: args.brand_website,
    crawlFindings: args.crawl_findings,
    ownPages: args.own_pages,
    maxActions: 5,
  });

  if (plan.length === 0) {
    return `<p class="muted">No tracked competitor currently leads on a measured prompt. Defend the strongest pages behind your current citations and repeat the same prompt set on the next run.</p>`;
  }

  return `<div class="actions">${plan.map((action) => {
    // Also surface any grounded_source citation captured for the top losing gap
    // when the action doesn't already carry a URL from search_results_json.
    let urls = action.urls.filter(safeHttpUrl);
    if (urls.length === 0 && rows.length > 0) {
      const matchingGap = rows.find((g) => action.evidence.includes(g.prompt_text));
      const comp = matchingGap?.competitors[0];
      const fallbackUrl = matchingGap && comp
        ? findGroundedSource(args.citations, matchingGap.prompt_id, comp.name)
        : null;
      if (fallbackUrl) urls = [fallbackUrl];
    }
    const bucketCls = action.bucket === "Technical"
      ? "tag-loss"
      : action.bucket === "Off-Site"
        ? "tag-warn"
        : action.bucket === "On-Site"
          ? "tag-accent"
          : "";
    const linksHtml = urls.length > 0
      ? `<p>${urls.map((u) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer">Inspect cited source (${escapeHtml(resolveSourceDomain({ url: u }).domain)}) →</a>`).join(" &middot; ")}</p>`
      : "";
    const outreachHtml = action.outreach
      ? `<p class="muted"><strong>Playbook:</strong> ${escapeHtml(action.outreach)}</p>`
      : "";
    return `<article class="action"><span class="action-rank">Priority ${action.priority}<br><span class="tag ${bucketCls}" style="margin-top:6px">${escapeHtml(action.bucket)}</span></span><h3>${escapeHtml(action.title)}</h3><p>${escapeHtml(action.summary)}</p><p class="muted"><strong>Evidence:</strong> ${escapeHtml(action.evidence)} · ${escapeHtml(action.impact)}</p>${outreachHtml}${linksHtml}</article>`;
  }).join("")}</div>`;
}

function renderSourceAnatomy(anatomy: SourceAnatomy, brandName: string): string {
  const shares = anatomy.categoryShares;
  const segments = [
    { key: "editorial" as const, label: "Editorial & listicles", color: "#b86b2b" },
    { key: "review" as const, label: "Review marketplaces", color: "#376b5b" },
    { key: "competitor" as const, label: "Competitor sites", color: "#9f3a21" },
    { key: "community" as const, label: "Community", color: "#756c60" },
    { key: "own" as const, label: "Your site", color: "#476f53" },
  ];
  const bar = `<div class="source-mix" role="img" aria-label="Retrieved source mix">${segments.map((s) => shares[s.key] > 0 ? `<span style="width:${round(shares[s.key] * 100)}%;background:${s.color}" title="${s.label}: ${formatPercent(shares[s.key])}"></span>` : "").join("")}</div>`;
  const legend = `<div class="source-legend">${segments.map((s) => `<span><span class="chart-key" style="margin-left:0;background:${s.color}"></span>${s.label} <strong>${formatPercent(shares[s.key])}</strong></span>`).join("")}</div>`;
  const rows = anatomy.topSources.slice(0, 10).map((s) => {
    const vState = s.verification?.state;
    const statusCls = s.status === "missing" ? "tag-loss" : s.status === "own" || s.status === "present" ? "tag-win" : "tag-warn";
    const statusLabel =
      s.status === "own"
        ? "Your site"
        : s.status === "competitor"
          ? "Competitor site"
          : vState === "verified_present"
            ? "Verified on page ✓"
            : vState === "verified_absent"
              ? `Confirmed missing (${brandName})`
              : s.status === "missing"
                ? `Not in metadata (${brandName})`
                : "Detected";
    const comps = s.competitorsPresent.length > 0 ? s.competitorsPresent.join(", ") : "—";
    return `<tr><td><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(s.domain)}</strong></a><div class="muted" style="font-size:13px">${escapeHtml(s.displayPath)}</div></td><td class="rate">${s.answersCiting} / ${s.totalAnswers}</td><td>${escapeHtml(comps)}</td><td><span class="tag ${statusCls}">${escapeHtml(statusLabel)}</span></td></tr>`;
  }).join("");
  return `<p class="section-intro">Across ${anatomy.totalUrls} retrieved web citations (${anatomy.uniqueDomains} unique domains), ${formatPercent(anatomy.thirdPartyShare)} were third-party sites rather than vendor domains. Focus outreach on high-frequency pages where competitors appear and ${escapeHtml(brandName)} is missing.</p>${bar}${legend}<table><thead><tr><th>Cited page</th><th>Answers</th><th>Competitors</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderCallSearchQueries(searchQueriesJson?: string): string {
  const queries = parseSearchQueries(searchQueriesJson);
  if (queries.length === 0) return "";
  const pills = queries
    .slice(0, 6)
    .map((q) => `<span class="tag" style="margin:2px 4px 2px 0">&ldquo;${escapeHtml(q)}&rdquo;</span>`)
    .join("");
  return `<div class="call-sources" style="margin-bottom:12px"><span class="kicker">What AI searched for (${queries.length})</span><div style="margin-top:6px">${pills}</div></div>`;
}

function renderCallSources(searchResultsJson: string): string {
  const sources = parseSearchResults(searchResultsJson);
  if (sources.length === 0) return "";
  const items = sources.slice(0, 8).map((s) => {
    const resolved = resolveSourceDomain(s);
    const label = s.title && s.title !== resolved.domain ? `${resolved.domain} — ${s.title}` : `${resolved.domain}${resolved.displayPath}`;
    return `<li><a href="${escapeHtml(resolved.isVertexRedirect ? `https://${resolved.domain}` : s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a></li>`;
  }).join("");
  return `<div class="call-sources"><span class="kicker">Grounded sources retrieved (${sources.length})</span><ul>${items}</ul></div>`;
}

function inferPromptsFromRates(rates: CitationRate[]): PromptRow[] {
  const seen = new Map<string, PromptRow>();
  for (const r of rates) {
    if (seen.has(r.prompt_id)) continue;
    seen.set(r.prompt_id, {
      prompt_id: r.prompt_id,
      prompt_text: r.prompt_text,
      provider: r.provider,
      model: "",
      config_blob: "{}",
      created_at: "",
    });
  }
  return [...seen.values()];
}

export function findGroundedSource(
  citations: CitationRow[],
  promptId: string,
  competitor: string,
): string | null {
  const counts = new Map<string, number>();
  for (const citation of citations) {
    if (
      citation.prompt_id !== promptId ||
      citation.brand !== competitor ||
      citation.kind !== "grounded_source" ||
      !safeHttpUrl(citation.matched_text)
    ) continue;
    counts.set(citation.matched_text, (counts.get(citation.matched_text) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function safeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function websiteLabel(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function renderMethodology(
  args: HtmlReportArgs,
  successfulSamples: number,
  expectedSamples: number,
): string {
  const models = Array.from(new Set((
    args.configured_models ?? args.prompts ?? []
  ).map(
    (entry) => `${entry.provider}: ${entry.model}`,
  ))).sort();
  const modelList = models.length > 0
    ? `<ul>${models.map((model) => `<li>${escapeHtml(model)}</li>`).join("")}</ul>`
    : `<p class="muted">Model identifiers were not available for this report.</p>`;
  return `<div class="methodology"><div><p><strong>What was measured.</strong> ${successfulSamples} successful grounded API responses out of ${expectedSamples} planned calls. A citation rate is the share of repeated samples where a tracked brand appeared in the answer or a grounded source.</p><p><strong>How to read it.</strong> Treat this as a directional snapshot, not an absolute market-share metric. Small sample sizes are intentionally shown rather than hidden behind false precision.</p></div><div><p><strong>Models queried.</strong></p>${modelList}<p><strong>Important limit.</strong> Provider APIs with web search can differ from the consumer ChatGPT, Claude, Gemini, Perplexity, or Grok apps because prompts, system instructions, rollout versions, and personalization differ.</p></div></div>`;
}

function renderProviderChart(rates: CitationRate[], brand: string, competitors: string[]): string {
  const providers = Array.from(new Set(rates.map((r) => r.provider))).sort();
  if (providers.length === 0) return `<p class="muted">No provider data yet.</p>`;
  const options = competitors.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  const groups = (competitors.length ? competitors : [""]).map((competitor, index) => {
    const rows = providers
      .map((provider) => {
        const brandRate = averageRate(rates, provider, brand);
        const compRate = competitor ? averageRate(rates, provider, competitor) : 0;
        return `<div class="chart-row"><strong>${escapeHtml(providerLabel(provider))}</strong><div><div class="chart-track"><span style="width:${round(brandRate * 100)}%"></span></div><div class="chart-track" style="margin-top:5px"><span style="width:${round(compRate * 100)}%;background:var(--accent-2)"></span></div></div><span class="rate">${formatPercent(brandRate)}</span></div>`;
      })
      .join("");
    return `<div data-competitor="${escapeHtml(competitor)}" style="${index === 0 ? "" : "display:none"}">${rows}</div>`;
  });
  const select = competitors.length > 1 ? `<label class="comparison-label" for="competitor-select">Compare with</label><select id="competitor-select" class="select" data-competitor-select>${options}</select>` : "";
  return `${select}<p class="muted"><span class="chart-key own"></span>${escapeHtml(brand)} <span class="chart-key other"></span>${competitors.length > 1 ? "Selected competitor" : escapeHtml(competitors[0] ?? "No competitor")}</p>${groups.join("")}`;
}

function renderHistory(history: HistoryPoint[], brands: string[]): string {
  return brands
    .map((brand) => {
      const values = history.map((point) => point.rates.get(brand) ?? 0);
      return `<div class="chart-row"><strong>${escapeHtml(brand)}</strong><svg class="spark" viewBox="0 0 160 42" role="img" aria-label="${escapeHtml(brand)} history"><path d="${sparklinePath(values, 160, 42, 4)}"></path></svg><span class="rate">${formatPercent(values.at(-1) ?? 0)}</span></div>`;
    })
    .join("");
}

function renderTrend(trend: number | null): string {
  if (trend === null) return `<span>No previous run in window</span>`;
  if (trend === 0) return `<span>Flat vs previous run</span>`;
  const arrow = trend > 0 ? "up" : "down";
  return `<span>${arrow} <b>${formatPercent(Math.abs(trend))}</b> vs previous run</span>`;
}

function computeVisibility(rows: CitationRate[]): number {
  if (rows.length === 0) return 0;
  return rows.filter((r) => r.rate > 0).length / rows.length;
}

function computeHistory(args: HtmlReportArgs): HistoryPoint[] {
  const promptProvider = new Map(args.rates.map((r) => [r.prompt_id, r.provider]));
  const runOrder = args.runs.length
    ? args.runs
    : Array.from(new Set(args.calls.map((c) => c.run_id))).map((run_id) => ({
        run_id,
        started_at: args.calls.find((c) => c.run_id === run_id)?.ts ?? "",
        finished_at: null,
        config_hash: "",
      }));
  return runOrder.map((run) => {
    const calls = args.calls.filter(
      (c) => c.run_id === run.run_id && c.error_code === null,
    );
    const citations = args.citations.filter((c) => c.run_id === run.run_id);
    const brands = new Map<string, Set<string>>();
    for (const cit of citations) {
      const provider = promptProvider.get(cit.prompt_id);
      if (!provider) continue;
      const key = `${cit.prompt_id}|${provider}|${cit.sample_index}`;
      if (!brands.has(cit.brand)) brands.set(cit.brand, new Set());
      brands.get(cit.brand)!.add(key);
    }
    const sampleTotal = calls.length || 1;
    const rates = new Map<string, number>();
    for (const [brand, samples] of brands) rates.set(brand, samples.size / sampleTotal);
    return { run_id: run.run_id, label: formatDate(run.started_at), rates };
  });
}

function computeVisibilityTrend(args: HtmlReportArgs): number | null {
  const runIds = args.runs.map((run) => run.run_id);
  if (runIds.length < 2) return null;
  const latest = runIds.at(-1)!;
  const previous = runIds.at(-2)!;
  return visibilityForRun(args, latest) - visibilityForRun(args, previous);
}

function visibilityForRun(args: HtmlReportArgs, runId: string): number {
  const providerByPrompt = new Map(args.rates.map((r) => [r.prompt_id, r.provider]));
  const pairs = new Set<string>();
  for (const call of args.calls.filter(
    (c) => c.run_id === runId && c.error_code === null,
  )) {
    const provider = providerByPrompt.get(call.prompt_id);
    if (provider) pairs.add(`${call.prompt_id}|${provider}`);
  }
  if (pairs.size === 0) return 0;
  const citedPairs = new Set<string>();
  for (const cit of args.citations.filter((c) => c.run_id === runId && c.brand === args.brand_name)) {
    const provider = providerByPrompt.get(cit.prompt_id);
    const key = `${cit.prompt_id}|${provider}`;
    if (provider && pairs.has(key)) citedPairs.add(key);
  }
  return citedPairs.size / pairs.size;
}

function topCompetitorNames(rates: CitationRate[], competitors: string[]): string[] {
  return competitors
    .map((name) => ({ name, rate: rates.filter((r) => r.brand === name).reduce((sum, r) => sum + r.rate, 0) }))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 3)
    .map((r) => r.name);
}

function findRecentCall(calls: CallRow[], rates: CitationRate[], gap: GapRow): CallRow | null {
  const providerByPrompt = new Map(rates.map((r) => [r.prompt_id, r.provider]));
  const matches = calls
    .filter((c) => c.error_code === null && c.prompt_id === gap.prompt_id && providerByPrompt.get(c.prompt_id) === gap.provider)
    .sort((a, b) => b.ts.localeCompare(a.ts));
  return matches[0] ?? null;
}

function renderResponseHtml(text: string, brand: string, competitor?: string): string {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/\s+###\s+/g, "\n\n### ")
    .replace(/\s+(\d+)\.\s+\*\*/g, "\n$1. **")
    .trim();
  const lines = normalized.split("\n");
  const out: string[] = [];
  let listItems: string[] = [];
  let listTag = "ol";
  let listStart = 1;

  function flushList(): void {
    if (listItems.length === 0) return;
    out.push(`<${listTag}${listTag === "ol" && listStart !== 1 ? ` start="${listStart}"` : ""}>${listItems.map((item) => `<li>${formatResponseInline(item, brand, competitor)}</li>`).join("")}</${listTag}>`);
    listItems = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      flushList();
      out.push(`<p class="response-heading">${formatResponseInline(heading[1]!, brand, competitor)}</p>`);
      continue;
    }
    const item = /^(\d+\.|[-*+])\s+(.+)$/.exec(line);
    if (item) {
      const tag = /^\d/.test(item[1]!) ? "ol" : "ul";
      if (tag !== listTag) flushList();
      listTag = tag;
      if (listItems.length === 0) listStart = tag === "ol" ? Number.parseInt(item[1]!, 10) : 1;
      listItems.push(item[2]!);
      continue;
    }
    flushList();
    out.push(`<p>${formatResponseInline(line, brand, competitor)}</p>`);
  }
  flushList();

  return out.length > 0 ? out.join("") : formatResponseInline(normalized, brand, competitor);
}

function formatResponseInline(text: string, brand: string, competitor?: string): string {
  // Parse links before escaping/highlighting: model text must never become HTML,
  // and brand names must never be substituted inside link attributes.
  const pattern = /\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g;
  const formatText = (value: string) => highlightText(
    escapeHtml(value).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>"), brand, competitor,
  );
  let result = "";
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    result += formatText(text.slice(offset, match.index));
    result += safeHttpUrl(match[2]!)
      ? `<a href="${escapeHtml(match[2]!)}" target="_blank" rel="noopener noreferrer">${formatText(match[1]!)}</a>`
      : formatText(match[0]);
    offset = match.index! + match[0].length;
  }
  return result + formatText(text.slice(offset));
}

function highlightText(escapedHtml: string, brand: string, competitor?: string): string {
  const names = [brand, competitor].filter((v): v is string => Boolean(v)).sort((a, b) => b.length - a.length);
  if (names.length === 0) return escapedHtml;
  const pattern = new RegExp(`(${names.map(escapeRegExp).join("|")})`, "gi");
  return escapedHtml.replace(pattern, (match) => {
    const cls = match.toLowerCase() === brand.toLowerCase() ? "mark-brand" : "mark-competitor";
    return `<span class="${cls}">${match}</span>`;
  });
}

function averageRate(rates: CitationRate[], provider: string, brand: string): number {
  const rows = rates.filter((r) => r.provider === provider && r.brand === brand);
  if (rows.length === 0) return 0;
  return rows.reduce((sum, r) => sum + r.rate, 0) / rows.length;
}

function formatDateRange(calls: CallRow[], sinceIso: string): string {
  if (calls.length === 0) return `Window since ${formatDate(sinceIso)}`;
  const sorted = [...calls].sort((a, b) => a.ts.localeCompare(b.ts));
  return `${formatDate(sorted[0]!.ts)} to ${formatDate(sorted.at(-1)!.ts)}`;
}

function formatDate(value: string): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
