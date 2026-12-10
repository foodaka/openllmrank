// Google OAuth for Search Console (authorization-code flow, offline access).
//
// We ask for read-only Search Console plus the account email (so the UI can
// say which Google account is connected). Nothing here touches the database.
//
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET  from Google Cloud Console
//   redirect URI                            <origin>/api/google/callback

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { GscError } from "./client";

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GSC_OAUTH_SCOPES = ["openid", "email", GSC_SCOPE] as const;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKEN_TIMEOUT_MS = 10_000;
/** A connect attempt must finish within this long. */
export const OAUTH_STATE_TTL_SECONDS = 15 * 60;

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export function googleOAuthConfig(
  origin: string,
  env: Record<string, string | undefined> = process.env,
): GoogleOAuthConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: `${origin.replace(/\/+$/, "")}/api/google/callback` };
}

export function buildAuthUrl(cfg: GoogleOAuthConfig, state: string): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GSC_OAUTH_SCOPES.join(" "));
  // offline + consent: Google only returns a refresh token on a consent screen.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", state);
  return url.toString();
}

// ── State ──────────────────────────────────────────────────────────────────
// The state parameter binds the callback to the brand and user that started
// it, and expires. A nonce also goes into an httpOnly cookie, so a state
// value lifted from someone else's browser is useless on its own.

export type OAuthState = { brandId: string; userId: string; nonce: string; exp: number };

export function newNonce(): string {
  return randomBytes(16).toString("base64url");
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function encodeState(state: OAuthState, secret: string): string {
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function decodeState(raw: string, secret: string, now: number = Date.now()): OAuthState | null {
  const [payload, mac] = raw.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OAuthState;
    if (typeof state.exp !== "number" || state.exp * 1000 < now) return null;
    if (!state.brandId || !state.userId || !state.nonce) return null;
    return state;
  } catch {
    return null;
  }
}

// ── Token endpoint ─────────────────────────────────────────────────────────

export type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
};

async function postToken(body: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenResponse> {
  let res: Response;
  try {
    res = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch (e) {
    // A slow or unreachable token endpoint is an outage, not a revoked grant.
    throw new GscError("upstream", `Google token endpoint unreachable: ${(e as Error).message}`);
  }
  const json = (await res.json().catch(() => ({}))) as TokenResponse & { error?: string; error_description?: string };
  if (!res.ok) {
    if (json.error === "invalid_grant") {
      throw new GscError("auth", "Google access was revoked or expired. Reconnect Search Console.");
    }
    throw new GscError(res.status >= 500 ? "upstream" : "auth", `Google token error ${res.status}: ${json.error ?? "unknown"}`);
  }
  return json;
}

export function exchangeCode(cfg: GoogleOAuthConfig, code: string, fetchImpl: typeof fetch = fetch): Promise<TokenResponse> {
  return postToken(
    {
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: "authorization_code",
    },
    fetchImpl,
  );
}

export function refreshAccessToken(
  cfg: Pick<GoogleOAuthConfig, "clientId" | "clientSecret">,
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TokenResponse> {
  return postToken(
    {
      refresh_token: refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      grant_type: "refresh_token",
    },
    fetchImpl,
  );
}

/** True when the user left the Search Console box ticked on Google's screen. */
export function hasSearchConsoleScope(scope: string | undefined): boolean {
  return (scope ?? "").split(/\s+/).includes(GSC_SCOPE);
}

/** The email claim from an id_token. Display only: never used for auth. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { email?: unknown };
    return typeof claims.email === "string" ? claims.email : null;
  } catch {
    return null;
  }
}
