"use client";

// The Google start on the add-brand page (beta, google_search flag):
// connect Search Console, pick a property, and the form below is drafted
// from it. Nothing here creates a brand; saving the form does.

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { GscSite } from "@openllmrank/shared/gsc";

async function call(method: "POST" | "DELETE", body?: unknown): Promise<string | null> {
  const res = await fetch("/api/google/onboarding", {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return json.error ?? "Something went wrong. Try again.";
}

/** Not connected yet: the offer, above the ordinary form. */
export function GoogleStartOffer({ configured, free = false }: { configured: boolean; free?: boolean }) {
  return (
    <section className="google-start" aria-label="Start from Google Search Console">
      <div className="google-start-head">
        <div>
          <span className="kicker">Start from Google <span className="gs-beta">Beta</span></span>
          <p>{free ? "Connect Search Console and see your Google data here, free." : "Already in Search Console? Draft this brand from your real searches."}</p>
        </div>
        {configured ? (
          <a className="btn-secondary" href="/api/google/connect">Connect Search Console</a>
        ) : null}
      </div>
      <p className="gs-fine">
        {!configured
          ? "Google sign-in isn't configured on this server yet (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GSC_TOKEN_KEY)."
          : free
          ? "Read-only, no card. You get your searches, the ones close to page one, and how often Google's AI answers show your pages, synced every night."
          : "Read-only. We fill in your website, show the searches that already bring people to you, and keep your Google data next to your AI citations once the brand is saved."}
      </p>
    </section>
  );
}

/** Connected, no property yet: choose which site this brand is. */
export function GooglePropertyStep({
  sites,
  sitesError,
  googleEmail,
}: {
  sites: GscSite[] | null;
  sitesError: string | null;
  googleEmail: string | null;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(sites?.[0]?.siteUrl ?? "");
  const [busy, setBusy] = useState<"save" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy("save");
    setError(await call("POST", { siteUrl: choice }));
    setBusy(null);
    router.refresh();
  }
  async function cancel() {
    setBusy("cancel");
    await call("DELETE");
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="gs-connect">
      <span className="kicker">Add a brand <span className="gs-beta">From Google</span></span>
      <h1 className="standfirst">Which site do you want to track?</h1>
      {googleEmail ? <p className="gs-lede">Connected as <b>{googleEmail}</b>. Pick the Search Console property for the brand you&apos;re adding.</p> : null}
      {sitesError ? <p className="note" role="alert">Google didn&apos;t list your properties: {sitesError}</p> : null}
      {sites && sites.length === 0 ? (
        <p className="note" role="status">This Google account has no verified Search Console properties. Connect with another account, or fill the brand in yourself.</p>
      ) : null}
      {sites && sites.length > 0 ? (
        <>
          <div className="gs-picker" role="radiogroup" aria-label="Search Console property">
            {sites.map((s) => (
              <label key={s.siteUrl}>
                <input type="radio" name="gsc-site" value={s.siteUrl} checked={choice === s.siteUrl} onChange={() => setChoice(s.siteUrl)} />
                <span>{s.siteUrl}</span>
                <small>{s.siteUrl.startsWith("sc-domain:") ? "Domain" : "URL prefix"}</small>
              </label>
            ))}
          </div>
          <button type="button" className="btn-primary" onClick={save} disabled={busy !== null || !choice}>
            {busy === "save" ? "Reading your searches…" : "Use this site"}
          </button>
        </>
      ) : null}
      {error ? <p className="note" role="alert">{error}</p> : null}
      <p className="gs-tools">
        <a href="/api/google/connect">Use a different Google account</a>
        <span aria-hidden>·</span>
        <button type="button" onClick={cancel} disabled={busy !== null}>Cancel</button>
      </p>
    </div>
  );
}

/** Property chosen: one line above the form saying where the draft comes from. */
export function GoogleStartStatus({ siteUrl, googleEmail }: { siteUrl: string; googleEmail: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function run(method: "POST" | "DELETE", body?: unknown) {
    setBusy(true);
    await call(method, body);
    setBusy(false);
    router.refresh();
  }

  return (
    <p className="gs-tools google-start-status">
      <span>
        Starting from <b>{siteUrl}</b>
        {googleEmail ? ` (${googleEmail})` : ""}
      </span>
      <span aria-hidden>·</span>
      <button type="button" onClick={() => run("POST", { siteUrl: null })} disabled={busy}>Change site</button>
      <span aria-hidden>·</span>
      <button type="button" onClick={() => run("DELETE")} disabled={busy}>Don&apos;t use Google</button>
    </p>
  );
}
