import Link from "next/link";
import { HOSTED_CAPS } from "@openllmrank/shared/config";
import type { GscSite } from "@openllmrank/shared/gsc";
import { brandWordFromSiteUrl } from "@openllmrank/shared/gsc";
import { brandNameFromWord } from "@/lib/brand-writes";
import { getBrands, getSubscription } from "@/lib/dashboard-data";
import { getOnboarding, listOnboardingSites, loadGoogleDraft } from "@/lib/google-onboarding";
import { googleSearchAccess, googleSearchConfigured } from "@/lib/google-search";
import { BrandForm } from "../../_components/brand-form";
import { GoogleOnlyForm } from "../../_components/google-only-form";
import { GooglePropertyStep, GoogleStartOffer, GoogleStartStatus } from "../../_components/google-start";
import { createBrandAction } from "../actions";

// Add-brand (E5). The subscription already covers the run, so there is no
// payment step: the form writes brands.config_jsonb and the scheduler queues
// the first run on its next tick.
//
// With the google_search flag on, the brand can start from Search Console
// instead of a blank form (lib/google-onboarding.ts):
//   not connected      the form, with an offer to connect above it
//   connected          pick the property this brand is
//   property chosen    the form, website filled in, real searches to add
//                      as questions, and an AI draft built on them
//
// Without a subscription the same Google start creates a free brand that
// has Google data only (createGoogleBrand in lib/brand-writes.ts).

const GOOGLE_ERRORS: Record<string, string> = {
  denied: "Google sign-in was cancelled. Nothing was connected.",
  expired: "That sign-in took too long or came from another browser. Start again.",
  scope_not_granted: "The Search Console box wasn't ticked on Google's screen, so we can't read your data. Connect again and leave it ticked.",
  no_refresh_token: "Google didn't give us lasting access. Connect again; if it repeats, remove openllmrank under myaccount.google.com → Security → Third-party access first.",
  connect_failed: "Connecting failed on our side. Try again in a minute.",
  not_configured: "Google sign-in isn't set up on this server yet (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GSC_TOKEN_KEY).",
};

export const dynamic = "force-dynamic";

export default async function NewBrandPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const query = await searchParams;
  const [subscription, brands] = await Promise.all([getSubscription(), getBrands()]);
  const active = subscription?.status === "active";

  const google = await googleSearchAccess();
  const onboarding = google.enabled && google.userId ? await getOnboarding(google.userId) : null;
  const flash = query.error ? (
    <p className="note" role="alert">{GOOGLE_ERRORS[query.error] ?? "Something went wrong. Try again."}</p>
  ) : null;

  if (onboarding && !onboarding.site_url) {
    let sites: GscSite[] | null = null;
    let sitesError: string | null = null;
    try {
      sites = await listOnboardingSites(google.userId!);
    } catch (e) {
      sitesError = (e as Error).message;
    }
    return (
      <>
        {flash}
        <GooglePropertyStep sites={sites} sitesError={sitesError} googleEmail={onboarding.google_email} />
      </>
    );
  }

  const origin = process.env.NEXT_PUBLIC_SITE_ORIGIN ?? "http://localhost:3000";
  const defaultName = onboarding?.site_url ? brandNameFromWord(brandWordFromSiteUrl(onboarding.site_url)) : "";

  // No subscription: a brand can still start free, with Google data only.
  if (!active) {
    const first = brands.length === 0;
    if (onboarding?.site_url) {
      return (
        <>
          <span className="kicker">Add a brand <span className="gs-beta">Free</span></span>
          <h1 className="standfirst">Start with what Google already knows.</h1>
          <p className="sub">
            We import 16 months of Search Console history for this site and sync it every night: your searches,
            the ones close to page one, and how often Google&apos;s AI answers show your pages. Tracking what
            ChatGPT and the other assistants say comes later, when you want it.
          </p>
          {flash}
          <GoogleStartStatus siteUrl={onboarding.site_url} googleEmail={onboarding.google_email} />
          <GoogleOnlyForm defaultName={defaultName} submitLabel="Create brand" />
        </>
      );
    }
    return (
      <>
        <span className="kicker">Add a brand</span>
        <h1 className="standfirst">
          {google.enabled
            ? "Start free with Google, or track AI answers for $49 a month."
            : first
              ? "Tracking a brand needs a subscription."
              : "Tracking more brands needs a subscription."}
        </h1>
        {flash}
        {google.enabled && <GoogleStartOffer configured={googleSearchConfigured(origin)} free />}
        <p className="sub">
          $49 a month covers as many brands as you want to track in AI answers, with weekly
          runs on up to three and monthly beyond that.
        </p>
        <Link href="/dashboard/billing" className="btn-primary">
          See the plan
        </Link>
      </>
    );
  }

  const draft = onboarding ? await loadGoogleDraft(google.userId!) : null;

  if (draft) {
    return (
      <>
        <span className="kicker">Add a brand <span className="gs-beta">From Google</span></span>
        <h1 className="standfirst">
          {draft.queries.length > 0
            ? "Here is what Google already sends you. Now pick what to track in AI answers."
            : "Your site is connected. Now pick what to track in AI answers."}
        </h1>
        <p className="sub">
          Check the draft, add your competitors, and choose the questions. Saving starts the first AI run and
          imports 16 months of Search Console history.
        </p>
        {flash}
        <GoogleStartStatus siteUrl={draft.siteUrl} googleEmail={draft.googleEmail} />
        {draft.queriesError && (
          <p className="note" role="status">Google didn&apos;t return your searches just now, so the list is missing. Everything else works.</p>
        )}
        <BrandForm
          action={createBrandAction}
          initial={{ name: "", website: draft.website ?? "", category: "", aliases: "", competitors: "", prompts: "" }}
          submitLabel="Start tracking"
          websiteAssist
          google={{ siteUrl: draft.siteUrl, queries: draft.queries }}
          maxPrompts={HOSTED_CAPS.max_prompts}
        />
        <GoogleOnlyForm defaultName={defaultName} submitLabel="Or skip AI tracking for now and keep only the Google data" compact />
        <p className="brand-tools">
          <Link href="/dashboard">Back to dashboard</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <span className="kicker">Add a brand</span>
      <h1 className="standfirst">What should we track?</h1>
      <p className="sub">
        Your brand, who you compete with, and the questions your buyers ask.
        The first run starts as soon as you save.
      </p>
      {flash}
      {google.enabled && <GoogleStartOffer configured={googleSearchConfigured(origin)} />}
      <BrandForm
        action={createBrandAction}
        initial={{ name: "", website: "", category: "", aliases: "", competitors: "", prompts: "" }}
        submitLabel="Start tracking"
        websiteAssist
      />
      <p className="brand-tools">
        <Link href="/dashboard">Back to dashboard</Link>
      </p>
    </>
  );
}
