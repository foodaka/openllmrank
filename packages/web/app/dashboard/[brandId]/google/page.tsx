import Link from "next/link";
import { notFound } from "next/navigation";
import { HOSTED_CAPS, HostedConfigSchema } from "@openllmrank/shared/config";
import { rankSitesForWebsite, type GscSite, type TrackedQuestion } from "@openllmrank/shared/gsc";
import type { SourceSummary } from "openllmrank/src/core/insights";
import { getBrand, getMetrics } from "@/lib/dashboard-data";
import {
  getConnection,
  getLatestSnapshot,
  googleSearchAccess,
  googleSearchConfigured,
  listSitesForBrand,
} from "@/lib/google-search";
import { buildGooglePageData } from "@/lib/google-page-data";
import { userClient } from "@/lib/supabase-server";
import { getBrandWorkspaceData, type ActionStateMap } from "@/lib/workspace-data";
import { GoogleSearchView } from "../../_components/google-search";

// Google Search (beta): this brand's Search Console data next to its AI
// citations. Hidden (404) unless the google_search flag is on for the
// signed-in user. See lib/google-search.ts and packages/shared/src/gsc.

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  denied: "Google sign-in was cancelled. Nothing was connected.",
  expired: "That sign-in took too long or came from another browser. Start again.",
  scope_not_granted: "The Search Console box wasn't ticked on Google's screen, so we can't read your data. Connect again and leave it ticked.",
  no_refresh_token: "Google didn't give us lasting access. Connect again; if it repeats, remove openllmrank under myaccount.google.com → Security → Third-party access first.",
  connect_failed: "Connecting failed on our side. Try again in a minute.",
  not_configured: "Google sign-in isn't set up on this server yet (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GSC_TOKEN_KEY).",
};

export default async function GoogleSearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ brandId: string }>;
  searchParams: Promise<{ error?: string; step?: string; tab?: string }>;
}) {
  const { brandId } = await params;
  const query = await searchParams;
  const supabase = await userClient();
  const access = await googleSearchAccess(supabase);
  if (!access.enabled) notFound();

  const brand = await getBrand(brandId);
  if (!brand || brand.archived_at) notFound();

  const [connection, latest, metrics, configRow] = await Promise.all([
    getConnection(brandId),
    getLatestSnapshot(brandId),
    getMetrics(brandId),
    supabase.from("brands").select("config_jsonb").eq("id", brandId).maybeSingle(),
  ]);
  const config = HostedConfigSchema.safeParse(configRow.data?.config_jsonb);
  const trackedPrompts = config.success ? config.data.prompts : [];

  let sites: GscSite[] | null = null;
  let sitesError: string | null = null;
  if (connection?.status === "pending_property") {
    try {
      sites = rankSitesForWebsite(await listSitesForBrand(brandId), brand.website);
    } catch (e) {
      sitesError = (e as Error).message;
    }
  }

  let data = null;
  if (latest) {
    const workspace = metrics.length > 0 ? await getBrandWorkspaceData({ brand, metrics }) : null;
    let actionStates: ActionStateMap = workspace?.actionStates ?? {};
    if (!workspace) {
      const { data: rows } = await supabase.from("brand_action_states").select("action_key,status,shipped_at").eq("brand_id", brandId);
      actionStates = Object.fromEntries(
        ((rows ?? []) as { action_key: string; status: "open" | "shipped" | "dismissed"; shipped_at: string | null }[]).map((r) => [
          r.action_key,
          { status: r.status, shipped_at: r.shipped_at },
        ]),
      );
    }
    const trackedQuestions: TrackedQuestion[] = workspace
      ? workspace.questions.map((q) => ({ text: q.promptText, brandRate: q.brandRate, leader: q.leader }))
      : trackedPrompts.map((text) => ({ text, brandRate: null, leader: null }));
    const ownSources: SourceSummary[] = workspace?.sourceAnatomy.topSources ?? [];
    data = buildGooglePageData({
      snapshot: latest.snapshot,
      syncedAt: latest.synced_at,
      brandName: brand.name,
      trackedQuestions,
      ownSources,
      actionStates,
      hasAiReport: Boolean(workspace),
    });
  }

  const origin = process.env.NEXT_PUBLIC_SITE_ORIGIN ?? "http://localhost:3000";
  // A brand started from Google lands here while its first import runs.
  const importing = connection?.status === "active" && !latest && !connection.last_sync_error;
  return (
    <>
    {importing && <meta httpEquiv="refresh" content="20" />}
    {connection && !configRow.data?.config_jsonb && metrics.length === 0 && (
      <p className="note" role="status">
        This is Google&apos;s side. To see who ChatGPT and the other AI assistants cite for these searches,{" "}
        <Link href={`/dashboard/${brand.id}/settings`}>set up AI tracking</Link>.
      </p>
    )}
    <GoogleSearchView
      brand={{ id: brand.id, name: brand.name, website: brand.website }}
      configured={googleSearchConfigured(origin)}
      connection={connection}
      sites={sites}
      sitesError={sitesError}
      data={data}
      flash={query.error ? (ERRORS[query.error] ?? "Something went wrong. Try again.") : null}
      trackedPrompts={trackedPrompts}
      maxTracked={HOSTED_CAPS.max_prompts}
      chatEnabled={Boolean(process.env.OPENAI_API_KEY)}
      initialTab={query.tab ?? null}
    />
    </>
  );
}
