import { NextResponse } from "next/server";
import {
  OAUTH_STATE_TTL_SECONDS,
  buildAuthUrl,
  encodeState,
  googleOAuthConfig,
  newNonce,
} from "@openllmrank/shared/gsc";
import {
  authorizedBrand,
  googleSearchAccess,
  googleSearchConfigured,
  OAUTH_NONCE_COOKIE,
  oauthStateSecret,
  siteOrigin,
} from "../../../../../../lib/google-search";
import { userClient } from "../../../../../../lib/supabase-server";

// GET /api/brands/<id>/google/connect: start Google sign-in for Search
// Console. Beta: 404 unless the google_search flag is on for this user.

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  const { brandId } = await ctx.params;
  const supabase = await userClient();
  const access = await googleSearchAccess(supabase);
  if (!access.userId) return NextResponse.redirect(new URL(`/login?next=/dashboard/${brandId}/google`, req.url));
  if (!access.enabled) return new NextResponse("Not found", { status: 404 });

  const brand = await authorizedBrand(supabase, brandId);
  if (!brand) return new NextResponse("Not found", { status: 404 });

  const origin = siteOrigin(req);
  const cfg = googleOAuthConfig(origin);
  if (!cfg || !googleSearchConfigured(origin)) {
    return NextResponse.redirect(new URL(`/dashboard/${brandId}/google?error=not_configured`, req.url));
  }

  const nonce = newNonce();
  const state = encodeState(
    { brandId, userId: access.userId, nonce, exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SECONDS },
    oauthStateSecret(),
  );
  const res = NextResponse.redirect(buildAuthUrl(cfg, state));
  res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax",
    path: "/api/google/callback",
    maxAge: OAUTH_STATE_TTL_SECONDS,
  });
  return res;
}
