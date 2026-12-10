import { NextResponse } from "next/server";
import { z } from "zod";
import { GscError } from "@openllmrank/shared/gsc";
import { crossSite, googleSearchAccess } from "../../../../lib/google-search";
import { discardOnboarding, selectOnboardingProperty } from "../../../../lib/google-onboarding";
import { userClient } from "../../../../lib/supabase-server";

// The Search Console connection made on the add-brand page, before the
// brand exists (lib/google-onboarding.ts).
//
// POST   /api/google/onboarding  { siteUrl }  choose the property; null goes back to the list
// DELETE /api/google/onboarding               cancel: deletes the token and revokes it at Google
//
// Beta: 404 unless the google_search flag is on for the signed-in user.

export const dynamic = "force-dynamic";

const Body = z.object({ siteUrl: z.string().min(1).max(500).nullable() });

async function guard(req: Request) {
  if (crossSite(req)) return { error: NextResponse.json({ error: "Cross-site request refused" }, { status: 403 }) };
  const access = await googleSearchAccess(await userClient());
  if (!access.userId) return { error: NextResponse.json({ error: "Sign in" }, { status: 401 }) };
  if (!access.enabled) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { userId: access.userId };
}

export async function POST(req: Request): Promise<Response> {
  const g = await guard(req);
  if ("error" in g) return g.error!;
  let parsed: z.infer<typeof Body>;
  try {
    parsed = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const result = await selectOnboardingProperty(g.userId, parsed.siteUrl);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[google-onboarding] select failed", { message: (e as Error).message });
    if (e instanceof GscError && e.kind === "auth") {
      return NextResponse.json({ error: "Google access expired. Connect Search Console again." }, { status: 409 });
    }
    return NextResponse.json({ error: "Google Search Console didn't respond. Try again in a minute." }, { status: 502 });
  }
}

export async function DELETE(req: Request): Promise<Response> {
  const g = await guard(req);
  if ("error" in g) return g.error!;
  await discardOnboarding(g.userId);
  return NextResponse.json({ ok: true });
}
