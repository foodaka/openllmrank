import { NextResponse } from "next/server";
import {
  NEW_BRAND_STATE,
  OAUTH_STATE_TTL_SECONDS,
  buildAuthUrl,
  encodeState,
  googleOAuthConfig,
  newNonce,
} from "@openllmrank/shared/gsc";
import {
  googleSearchAccess,
  googleSearchConfigured,
  OAUTH_NONCE_COOKIE,
  oauthStateSecret,
  siteOrigin,
} from "../../../../lib/google-search";
import { userClient } from "../../../../lib/supabase-server";

// GET /api/google/connect: start Google sign-in from the add-brand page,
// before a brand exists. The callback stores the connection against the
// signed-in user; saving the brand attaches it (lib/google-onboarding.ts).
// Beta: 404 unless the google_search flag is on for this user.

export const dynamic = "force-dynamic";

const NEW_BRAND = "/dashboard/brands/new";

export async function GET(req: Request): Promise<Response> {
  const supabase = await userClient();
  const access = await googleSearchAccess(supabase);
  if (!access.userId) return NextResponse.redirect(new URL(`/login?next=${NEW_BRAND}`, req.url));
  if (!access.enabled) return new NextResponse("Not found", { status: 404 });

  const origin = siteOrigin(req);
  const cfg = googleOAuthConfig(origin);
  if (!cfg || !googleSearchConfigured(origin)) {
    return NextResponse.redirect(new URL(`${NEW_BRAND}?error=not_configured`, req.url));
  }

  const nonce = newNonce();
  const state = encodeState(
    { brandId: NEW_BRAND_STATE, userId: access.userId, nonce, exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SECONDS },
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
