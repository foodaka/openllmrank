import Link from "next/link";
import { notFound } from "next/navigation";
import {
  direction,
  elapsedPhrase,
  getBrand,
  getMetrics,
  getRunHistory,
  getSubscription,
  longDate,
  pct,
} from "@/lib/dashboard-data";
import { getRerunQuota } from "@/lib/rerun-quota";
import { userClient } from "@/lib/supabase-server";
import { buildSecondaryStandfirst } from "@/lib/trend-data";
import { getBrandWorkspaceData } from "@/lib/workspace-data";
import { computeGscInsights } from "@openllmrank/shared/gsc";
import { getConnection, getLatestSnapshot, googleSearchAccess } from "@/lib/google-search";
import { insightsAsActions } from "@/lib/google-page-data";
import { BrandWorkspace } from "../_components/brand-workspace";
import { TrendChart } from "../_components/trend-chart";
import { RateBars } from "../_components/rate-bars";
import { RerunControl } from "../_components/rerun-control";
import { SubscriptionNotice } from "../_components/subscription-notice";

// Brand home (E4, D11). Composition, top to bottom:
//
//   kicker      WEEK OF AUGUST 11
//   standfirst  one serif sentence saying what changed
//   trend       inline SVG, own + leading competitor rate per run
//   rate bars   you vs each competitor, latest run
//   providers   per-provider breakdown
//   link        read the full report
//
// Three states, because a dashboard is mostly empty at the start:
//   0 runs -> queued state with a refresh hint
//   1 run  -> standfirst with no direction claim, no trend line
//   2+     -> the full composition above

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Gemini",
  perplexity: "Perplexity",
  xai: "xAI",
};

const RERUN_MESSAGES: Record<string, string> = {
  quota: "You have used this period's manual re-runs. The schedule continues as planned.",
  in_flight: "A run is already in progress. Results land in about fifteen minutes.",
  no_subscription: "Manual re-runs need an active subscription.",
  no_config: "This brand has no tracking configuration yet. Add one in settings first.",
  not_found: "That brand could not be found.",
};

export default async function BrandDashboard({
  params,
  searchParams,
}: {
  params: Promise<{ brandId: string }>;
  searchParams: Promise<{ queued?: string; rerun?: string }>;
}) {
  const { brandId } = await params;
  const query = await searchParams;

  const brand = await getBrand(brandId);
  // RLS returns zero rows for another tenant's brand, so this is also the
  // cross-tenant response. 404, not 403 — do not confirm the id exists.
  if (!brand) notFound();

  const [metrics, history, subscription] = await Promise.all([
    getMetrics(brandId),
    getRunHistory(brandId),
    getSubscription(brand.user_id),
  ]);
  const latest = metrics.at(-1);
  const inFlight = history.some((job) => job.status === "paid" || job.status === "running");
  // First-run states, because the page a customer lands on after paying must
  // never say "nothing is happening" while something is:
  //   queued/running  -> on its way (page refreshes)
  //   due within 2min -> starting (the scheduler ticks every minute)
  //   last job failed -> we know, we retry, nothing to do on their end
  const dueSoon =
    !inFlight &&
    brand.cadence !== "paused" &&
    brand.next_run_at !== null &&
    new Date(brand.next_run_at).getTime() <= Date.now() + 2 * 60_000;
  const latestJob = history[0];
  const lastFailed = !inFlight && latestJob?.status === "failed";
  const providerCount = latest
    ? Object.keys(latest.per_provider_jsonb).length
    : null;
  const providerPhrase = providerCount
    ? `${providerCount} grounded provider${providerCount === 1 ? "" : "s"}`
    : "grounded AI providers";

  const quota =
    subscription?.status === "active"
      ? await getRerunQuota(await userClient(), brand.user_id, subscription.current_period_end)
      : null;

  const flashes = (
    <>
      {query.queued === "1" && (
        <p className="note" role="status">
          Re-run queued. Results land in about fifteen minutes; this page updates
          itself.
        </p>
      )}
      {query.rerun && RERUN_MESSAGES[query.rerun] && (
        <p className="note" role="alert">{RERUN_MESSAGES[query.rerun]}</p>
      )}
      <SubscriptionNotice subscription={subscription} brandName={brand.name} />
    </>
  );

  const settingsLink = (
    <p className="brand-tools">
      <Link href={`/dashboard/${brand.id}/settings`}>Brand settings</Link>
    </p>
  );

  if (!latest) {
    const headline = inFlight || dueSoon
      ? "Your first run is on its way."
      : lastFailed
        ? "Your first run hit a problem on our side."
        : "No runs yet.";
    const body = inFlight
      ? "We are querying five grounded AI providers with your questions right now. Reports take 10 to 15 minutes and land in your inbox; this page updates itself."
      : dueSoon
        ? "It starts within the next minute. Reports take 10 to 15 minutes and land in your inbox; this page updates itself."
        : lastFailed
          ? `A provider on our side failed during the run${brand.next_run_at ? `, and we will retry automatically at ${longDate(brand.next_run_at)}` : ""}. You have not been charged for it and there is nothing to do on your end; reply to your receipt email if you want a hand.`
          : subscription?.status === "active"
            ? "The next scheduled run will start shortly. You can also start one now."
            : "Runs start when a subscription is active.";
    // No AI run yet doesn't mean nothing to read: a brand started from
    // Google already has its Search Console data (google_search flag).
    const google = await googleSearchAccess();
    const googleConnection = google.enabled ? await getConnection(brand.id) : null;
    const googleNote = !google.enabled ? null : googleConnection ? (
      <p className="note" role="status">
        Search Console is connected, so your Google data is already here.{" "}
        <Link href={`/dashboard/${brand.id}/google`}>See Google Search</Link>
      </p>
    ) : (
      <p className="note" role="status">
        While you wait, connect Search Console to see your Google rankings next to your AI citations.{" "}
        <Link href={`/dashboard/${brand.id}/google`}>Connect Google Search</Link>
      </p>
    );
    // A Google-only brand: no tracking setup, never run. Say what the next
    // step is instead of "No runs yet."
    const { data: configRow } = await (await userClient())
      .from("brands")
      .select("config_jsonb")
      .eq("id", brand.id)
      .maybeSingle();
    if (!configRow?.config_jsonb && history.length === 0) {
      return (
        <>
          <span className="kicker">{brand.name}</span>
          <h1 className="standfirst">AI tracking isn&apos;t set up for {brand.name} yet.</h1>
          <p className="sub">
            {googleConnection
              ? "You have Google's side of the story. Add your competitors and the questions buyers ask, and we show who ChatGPT, Claude, Gemini, Perplexity and Grok cite for each one, every week."
              : "Add your competitors and the questions buyers ask, and we show who ChatGPT, Claude, Gemini, Perplexity and Grok cite for each one, every week."}
          </p>
          <Link href={`/dashboard/${brand.id}/settings`} className="btn-primary">
            Set up AI tracking
          </Link>
          {googleNote}
        </>
      );
    }

    return (
      <>
        <span className="kicker">{brand.name}</span>
        <h1 className="standfirst">{headline}</h1>
        <p className="sub">{body}</p>
        {flashes}
        {googleNote}
        {quota && !dueSoon && <RerunControl brandId={brand.id} quota={quota} inFlight={inFlight} />}
        {settingsLink}
        {(inFlight || dueSoon) && <meta httpEquiv="refresh" content="30" />}
      </>
    );
  }

  const workspace = await getBrandWorkspaceData({ brand, metrics });

  // Google Search (beta, google_search flag): Search Console insights join
  // the Actions list and share its open/shipped/dismissed states.
  if (workspace) {
    const supabase = await userClient();
    const google = await googleSearchAccess(supabase);
    const latestGoogle = google.enabled ? await getLatestSnapshot(brand.id) : null;
    if (latestGoogle) {
      const insights = computeGscInsights({
        snapshot: latestGoogle.snapshot,
        brandName: brand.name,
        trackedQuestions: workspace.questions.map((q) => ({ text: q.promptText, brandRate: q.brandRate, leader: q.leader })),
      });
      workspace.actions = [...workspace.actions, ...insightsAsActions(insights, workspace.actions.length + 1)];
    }
  }

  const previous = metrics.at(-2);
  const dir = previous
    ? direction(latest.own_citation_rate, previous.own_citation_rate)
    : null;
  const secondaryStandfirst = buildSecondaryStandfirst(metrics);

  const providerEntries = Object.entries(latest.per_provider_jsonb).sort(
    (a, b) => b[1] - a[1],
  );

  const overviewHeroSlot = (
    <>
      <span className="kicker">Week of {longDate(latest.computed_at)}</span>

      {/* The standfirst is generated from run_metrics, never hand-written, and
          never claims a direction it cannot support from two data points. */}
      <h1 className="standfirst">
        {brand.name} is cited in{" "}
        <span className="rate">{pct(latest.own_citation_rate)}</span> of your
        tracked answers
        {previous && dir !== "flat" ? (
          <>
            , <span className={dir!}>{dir === "up" ? "up" : "down"}</span> from{" "}
            <span className="rate">{pct(previous.own_citation_rate)}</span>{" "}
            {elapsedPhrase(previous.computed_at, latest.computed_at)}.
          </>
        ) : previous ? (
          <>, unchanged since {elapsedPhrase(previous.computed_at, latest.computed_at)}.</>
        ) : (
          <>.</>
        )}
      </h1>

      {secondaryStandfirst && (
        <p className="standfirst-secondary">{secondaryStandfirst}</p>
      )}

      <p className="sub">
        Across {latest.samples_total} sampled answers from {providerPhrase}.
        {brand.next_run_at && brand.cadence !== "paused"
          ? ` Next run ${longDate(brand.next_run_at)}.`
          : ""}
      </p>

      {flashes}
    </>
  );

  const trendSlot =
    metrics.length >= 2 ? (
      <TrendChart metrics={metrics} ownName={brand.name} />
    ) : (
      <p className="note">
        Your trend line starts with run two. One run is a snapshot; the point
        of tracking is the direction.
      </p>
    );

  const rateBarsSlot = (
    <RateBars
      ownName={brand.name}
      ownRate={latest.own_citation_rate}
      competitors={latest.per_competitor_jsonb}
    />
  );

  const footerControlsSlot = (
    <>
      {quota && <RerunControl brandId={brand.id} quota={quota} inFlight={inFlight} />}
      {settingsLink}
    </>
  );

  if (workspace) {
    return (
      <BrandWorkspace
        brandId={brand.id}
        brandName={brand.name}
        brandWebsite={brand.website}
        latestJobId={latest.job_id}
        latestDateLabel={longDate(latest.computed_at)}
        runsCount={metrics.length}
        providerEntries={providerEntries}
        workspace={workspace}
        overviewHeroSlot={overviewHeroSlot}
        trendSlot={trendSlot}
        rateBarsSlot={rateBarsSlot}
        footerControlsSlot={footerControlsSlot}
      />
    );
  }

  return (
    <>
      {overviewHeroSlot}
      {trendSlot}

      <hr className="rule" />

      <div className="section-head">
        <span className="kicker">Where you stand</span>
        <span className="brand-meta">
          Share of voice {pct(latest.share_of_voice)}
        </span>
      </div>
      {rateBarsSlot}

      <hr className="rule" />

      <span className="kicker">By provider</span>
      <div className="providers">
        {providerEntries.map(([id, rate]) => (
          <div className="provider" key={id}>
            <span className="provider-name">{PROVIDER_LABELS[id] ?? id}</span>
            <span className="provider-rate">{pct(rate)}</span>
          </div>
        ))}
      </div>

      <hr className="rule" />

      <p className="brand-footer-links">
        <Link href={`/reports/${latest.job_id}`}>
          Read the full {longDate(latest.computed_at)} report →
        </Link>
        {"  ·  "}
        <Link href={`/dashboard/${brand.id}/runs`}>
          All {metrics.length} run{metrics.length === 1 ? "" : "s"}
        </Link>
      </p>
      {footerControlsSlot}
    </>
  );
}
