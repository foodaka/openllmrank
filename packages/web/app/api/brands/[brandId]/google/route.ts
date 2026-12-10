import { NextResponse } from "next/server";
import { z } from "zod";
import { GscError } from "@openllmrank/shared/gsc";
import {
  authorizedBrand,
  claimSyncLock,
  crossSite,
  disconnectBrand,
  getConnection,
  googleSearchAccess,
  listSitesForBrand,
  syncBrandNow,
} from "../../../../../lib/google-search";
import { serviceClient, userClient } from "../../../../../lib/supabase-server";

// POST   /api/brands/<id>/google  { action: "select_property", siteUrl } | { action: "sync" }
// DELETE /api/brands/<id>/google  disconnect: deletes the token and all imported data
//
// Beta: 404 unless the google_search flag is on for the signed-in user.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("select_property"), siteUrl: z.string().min(1).max(500) }),
  z.object({ action: z.literal("sync") }),
]);

async function guard(req: Request, ctx: Ctx) {
  const { brandId } = await ctx.params;
  if (crossSite(req)) return { error: NextResponse.json({ error: "Cross-site request refused" }, { status: 403 }) };
  const supabase = await userClient();
  const access = await googleSearchAccess(supabase);
  if (!access.userId) return { error: NextResponse.json({ error: "Sign in" }, { status: 401 }) };
  if (!access.enabled) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const brand = await authorizedBrand(supabase, brandId);
  if (!brand) return { error: NextResponse.json({ error: "Brand not found" }, { status: 404 }) };
  return { supabase, brand };
}

function syncResponse(result: Awaited<ReturnType<typeof syncBrandNow>>) {
  if (result.ok) return NextResponse.json({ ok: true, warnings: result.snapshot.warnings });
  return NextResponse.json({ error: result.error, status: result.status }, { status: result.status === "active" ? 502 : 409 });
}

export async function POST(req: Request, ctx: Ctx): Promise<Response> {
  const g = await guard(req, ctx);
  if ("error" in g) return g.error!;
  const { brand } = g;

  let parsed: z.infer<typeof Body>;
  try {
    parsed = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const conn = await getConnection(brand.id);
  if (!conn) return NextResponse.json({ error: "Connect Google Search Console first." }, { status: 409 });
  if (parsed.action === "sync" && !conn.site_url) {
    return NextResponse.json({ error: "Pick a Search Console property first." }, { status: 409 });
  }
  // Atomic: two quick clicks can't both start a fetch against Google's quota.
  if (!(await claimSyncLock(conn.id))) {
    return NextResponse.json({ error: "A sync is already running. It takes about a minute." }, { status: 409 });
  }

  try {
    if (parsed.action === "select_property") {
      // Only a property this Google account can actually read.
      const sites = await listSitesForBrand(brand.id);
      if (!sites.some((s) => s.siteUrl === parsed.siteUrl)) {
        await releaseLock(conn.id);
        return NextResponse.json({ error: "That property isn't available to the connected Google account." }, { status: 400 });
      }
      const { error } = await serviceClient()
        .from("gsc_connections")
        .update({ site_url: parsed.siteUrl, status: "active", last_sync_error: null, sync_started_at: null })
        .eq("id", conn.id);
      if (error) throw new Error(error.message);
      await serviceClient().from("gsc_snapshots").delete().eq("brand_id", brand.id);
      return syncResponse(await syncBrandNow(brand.id));
    }
    return syncResponse(await syncBrandNow(brand.id));
  } catch (e) {
    await releaseLock(conn.id);
    const err = e as Error;
    console.error("[google] action failed", { brand_id: brand.id, action: parsed.action, message: err.message });
    if (err instanceof GscError && err.kind === "auth") {
      await serviceClient().from("gsc_connections").update({ status: "reconnect" }).eq("id", conn.id);
      return NextResponse.json({ error: "Google access expired. Reconnect Search Console.", status: "reconnect" }, { status: 409 });
    }
    return NextResponse.json({ error: "Google Search Console didn't respond. Try again in a minute." }, { status: 502 });
  }
}

async function releaseLock(connectionId: string): Promise<void> {
  await serviceClient().from("gsc_connections").update({ sync_started_at: null }).eq("id", connectionId);
}

export async function DELETE(req: Request, ctx: Ctx): Promise<Response> {
  const g = await guard(req, ctx);
  if ("error" in g) return g.error!;
  await disconnectBrand(g.brand.id);
  return NextResponse.json({ ok: true });
}
