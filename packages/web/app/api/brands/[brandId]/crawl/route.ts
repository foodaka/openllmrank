import { NextResponse } from "next/server";
import { domainInputToOrigin } from "@openllmrank/crawl";
import {
  CRAWLS_PER_DOMAIN_PER_DAY,
  domainCrawlsToday,
  hashIp,
  insertCheck,
  recentCheckForDomain,
} from "../../../../../lib/crawl-check";
import { userClient } from "../../../../../lib/supabase-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

/**
 * POST /api/brands/<id>/crawl
 * Queue a fresh crawl check for the logged-in user's brand website directly
 * from the Site Health tab of the Brand Workspace.
 */
export async function POST(_req: Request, ctx: Ctx) {
  const { brandId } = await ctx.params;
  const supabase = await userClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in" }, { status: 401 });

  const { data: brand } = await supabase
    .from("brands")
    .select("id,website")
    .eq("id", brandId)
    .is("archived_at", null)
    .maybeSingle();
  if (!brand) return NextResponse.json({ error: "Brand not found" }, { status: 404 });
  if (!brand.website) {
    return NextResponse.json(
      { error: "Add a website URL in Brand settings first." },
      { status: 400 },
    );
  }

  const origin = domainInputToOrigin(brand.website);
  if (!origin) {
    return NextResponse.json(
      { error: "The configured brand website is not a valid public domain." },
      { status: 400 },
    );
  }
  const normalized = { origin, domain: new URL(origin).hostname };

  // If a crawl is already queued or running, return it instead of double-queuing.
  const recent = await recentCheckForDomain(normalized.domain);
  if (recent && (recent.state === "queued" || recent.state === "running")) {
    return NextResponse.json({ ok: true, check_id: recent.id, state: recent.state, reused: true });
  }

  const count = await domainCrawlsToday(normalized.domain);
  if (count >= CRAWLS_PER_DOMAIN_PER_DAY) {
    return NextResponse.json(
      { error: "Daily crawl limit reached for this domain. Try again tomorrow." },
      { status: 429 },
    );
  }

  const checkId = await insertCheck({
    domain: normalized.domain,
    origin: normalized.origin,
    ipHash: hashIp(`user:${user.id}`),
  });

  if (!checkId) {
    const active = await recentCheckForDomain(normalized.domain);
    return NextResponse.json({
      ok: true,
      check_id: active?.id ?? null,
      state: active?.state ?? "queued",
      reused: true,
    });
  }

  return NextResponse.json({ ok: true, check_id: checkId, state: "queued" }, { status: 201 });
}
