import { NextResponse } from "next/server";
import {
  NEW_BRAND_STATE,
  decodeState,
  emailFromIdToken,
  encryptToken,
  exchangeCode,
  googleOAuthConfig,
  gscTokenKey,
  hasSearchConsoleScope,
} from "@openllmrank/shared/gsc";
import {
  authorizedBrand,
  googleSearchAccess,
  OAUTH_NONCE_COOKIE,
  oauthStateSecret,
  siteOrigin,
} from "../../../../lib/google-search";
import { sharedAccountOwner } from "../../../../lib/account";
import { saveOnboarding } from "../../../../lib/google-onboarding";
import { serviceClient, userClient } from "../../../../lib/supabase-server";

// GET /api/google/callback: Google sends the user back here after sign-in.
//
// Checks, in order: signed and unexpired state, the nonce cookie set when
// the flow started (so a state value alone is useless), the same signed-in
// user, the beta flag, brand access, then the code exchange. The user must
// leave the Search Console box ticked; Google lets them untick it.
//
// A flow started from the add-brand page has no brand yet (state.brandId is
// NEW_BRAND_STATE): the connection is stored against the signed-in user and
// the user goes back to /dashboard/brands/new to pick a property.

export const dynamic = "force-dynamic";

function back(req: Request, brandId: string | null, params: Record<string, string>): NextResponse {
  const path = brandId === NEW_BRAND_STATE ? "/dashboard/brands/new" : brandId ? `/dashboard/${brandId}/google` : "/dashboard";
  const url = new URL(path, req.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_NONCE_COOKIE, "", { path: "/api/google/callback", maxAge: 0 });
  return res;
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const state = decodeState(url.searchParams.get("state") ?? "", oauthStateSecret());
  if (!state) return back(req, null, {});

  const cookieNonce = req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${OAUTH_NONCE_COOKIE}=`))
    ?.slice(OAUTH_NONCE_COOKIE.length + 1);
  if (!cookieNonce || cookieNonce !== state.nonce) return back(req, state.brandId, { error: "expired" });

  const supabase = await userClient();
  const access = await googleSearchAccess(supabase);
  if (!access.userId || access.userId !== state.userId || !access.enabled) return back(req, null, {});
  if (state.brandId === NEW_BRAND_STATE) return connectForNewBrand(req, url, supabase, access.userId);
  const brand = await authorizedBrand(supabase, state.brandId);
  if (!brand) return back(req, null, {});

  if (url.searchParams.get("error")) return back(req, brand.id, { error: "denied" });
  const code = url.searchParams.get("code");
  if (!code) return back(req, brand.id, { error: "denied" });

  const cfg = googleOAuthConfig(siteOrigin(req));
  if (!cfg) return back(req, brand.id, { error: "not_configured" });

  try {
    const tokens = await exchangeCode(cfg, code);
    if (!hasSearchConsoleScope(tokens.scope)) return back(req, brand.id, { error: "scope_not_granted" });
    if (!tokens.refresh_token) return back(req, brand.id, { error: "no_refresh_token" });

    const { error } = await serviceClient()
      .from("gsc_connections")
      .upsert(
        {
          brand_id: brand.id,
          user_id: brand.user_id,
          connected_by: access.userId,
          google_email: emailFromIdToken(tokens.id_token),
          site_url: null,
          refresh_token_enc: encryptToken(tokens.refresh_token, gscTokenKey()),
          status: "pending_property",
          last_sync_error: null,
          sync_started_at: null,
        },
        { onConflict: "brand_id" },
      );
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("[google-callback] connect failed", { brand_id: brand.id, message: (e as Error).message });
    return back(req, brand.id, { error: "connect_failed" });
  }
  // Snapshots belong to the old property; a reconnect starts clean.
  await serviceClient().from("gsc_snapshots").delete().eq("brand_id", brand.id);
  return back(req, brand.id, { step: "property" });
}

/** The add-brand flow: keep the grant until the brand is saved. */
async function connectForNewBrand(
  req: Request,
  url: URL,
  supabase: Awaited<ReturnType<typeof userClient>>,
  userId: string,
): Promise<Response> {
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) return back(req, NEW_BRAND_STATE, { error: "denied" });
  const cfg = googleOAuthConfig(siteOrigin(req));
  if (!cfg) return back(req, NEW_BRAND_STATE, { error: "not_configured" });
  try {
    const tokens = await exchangeCode(cfg, code);
    if (!hasSearchConsoleScope(tokens.scope)) return back(req, NEW_BRAND_STATE, { error: "scope_not_granted" });
    if (!tokens.refresh_token) return back(req, NEW_BRAND_STATE, { error: "no_refresh_token" });
    await saveOnboarding({
      userId,
      accountId: (await sharedAccountOwner(supabase)) ?? userId,
      googleEmail: emailFromIdToken(tokens.id_token),
      refreshTokenEnc: encryptToken(tokens.refresh_token, gscTokenKey()),
    });
  } catch (e) {
    console.error("[google-callback] connect for new brand failed", { message: (e as Error).message });
    return back(req, NEW_BRAND_STATE, { error: "connect_failed" });
  }
  return back(req, NEW_BRAND_STATE, {});
}
