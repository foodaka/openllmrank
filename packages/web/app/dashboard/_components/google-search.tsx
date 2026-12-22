"use client";

// Google Search (beta). Editorial like the rest of the dashboard
// (DESIGN.md): kicker, serif standfirst, hairline-ruled stats, no cards.
// All numbers arrive precomputed from lib/google-page-data.ts.

import { useMemo, useRef, useState } from "react";
import { stripChatMarkers } from "@/lib/chat-markers";
import { useRouter } from "next/navigation";
import type { GscSite } from "@openllmrank/shared/gsc";
import type { GscConnection } from "@/lib/google-search";
import type { GooglePageData } from "@/lib/google-page-data";

type Props = {
  brand: { id: string; name: string; website: string | null };
  configured: boolean;
  connection: GscConnection | null;
  sites: GscSite[] | null;
  sitesError: string | null;
  data: GooglePageData | null;
  flash: string | null;
  trackedPrompts: string[];
  maxTracked: number;
  chatEnabled: boolean;
  initialTab?: string | null;
};

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const compact = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : fmt(n));
const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;
const pos = (n: number | null) => (n === null ? "–" : n.toFixed(1));
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const longDate = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function changePct(cur: number, prev: number): number | null {
  return prev > 0 ? (cur - prev) / prev : null;
}

function Delta({ cur, prev, kind }: { cur: number | null; prev: number | null; kind: "count" | "ctr" | "position" }) {
  if (cur === null || prev === null) return <div className="delta flat">no earlier data</div>;
  if (kind === "position") {
    const d = prev - cur; // lower is better
    if (Math.abs(d) < 0.05) return <div className="delta flat">no change vs {pos(prev)}</div>;
    return <div className={`delta ${d > 0 ? "up" : "down"}`}>{d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1)} places vs {pos(prev)}</div>;
  }
  if (kind === "ctr") {
    const d = (cur - prev) * 100;
    if (Math.abs(d) < 0.05) return <div className="delta flat">no change vs {pct(prev)}</div>;
    return <div className={`delta ${d > 0 ? "up" : "down"}`}>{d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1)} pts vs {pct(prev)}</div>;
  }
  const c = changePct(cur, prev);
  if (c === null) return <div className="delta flat">new vs 0</div>;
  if (Math.abs(c) < 0.005) return <div className="delta flat">no change vs {compact(prev)}</div>;
  return <div className={`delta ${c > 0 ? "up" : "down"}`}>{c > 0 ? "▲" : "▼"} {Math.abs(c * 100).toFixed(0)}% vs {compact(prev)}</div>;
}

async function postJson(url: string, body: unknown, method = "POST"): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, json };
}

// ── Connection states ──────────────────────────────────────────────────────

function ConnectScreen({ brand, configured, reconnect }: { brand: Props["brand"]; configured: boolean; reconnect?: boolean }) {
  const host = brand.website ? brand.website.replace(/^https?:\/\//, "").replace(/\/.*$/, "") : brand.name;
  return (
    <div className="gs-connect">
      <span className="kicker">Google Search <span className="gs-beta">Beta</span></span>
      <h1 className="standfirst">{reconnect ? "Reconnect Search Console to keep your data fresh." : `See what Google already knows about ${host}.`}</h1>
      <p className="gs-lede">
        Connect Google Search Console and we put your Google rankings next to your AI citations: which searches are close to page one,
        which pages Google&apos;s AI Overviews show, which pages rank on Google but get skipped by ChatGPT and the others, and which real
        searches you should track as questions.
      </p>
      <ol className="gs-steps">
        <li><b>Sign in with Google</b> and leave the Search Console box ticked. Access is read-only; we can&apos;t change anything.</li>
        <li><b>Pick the property</b> that matches {host}.</li>
        <li><b>We import 16 months of history</b>, then sync every night.</li>
      </ol>
      {configured ? (
        <a className="btn-primary" href={`/api/brands/${brand.id}/google/connect`}>{reconnect ? "Reconnect Google Search Console" : "Connect Google Search Console"}</a>
      ) : (
        <p className="note" role="status">Google sign-in isn&apos;t configured on this server yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GSC_TOKEN_KEY.</p>
      )}
      <p className="gs-fine">Disconnecting later deletes the stored Google token and every bit of imported data.</p>
    </div>
  );
}

function PropertyPicker({ brand, sites, sitesError, googleEmail }: { brand: Props["brand"]; sites: GscSite[] | null; sitesError: string | null; googleEmail: string | null }) {
  const router = useRouter();
  const [choice, setChoice] = useState(sites?.[0]?.siteUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/brands/${brand.id}/google`, { action: "select_property", siteUrl: choice });
    setBusy(false);
    if (!ok) setError(String(json.error ?? "Could not save that property."));
    router.refresh();
  }
  return (
    <div className="gs-connect">
      <span className="kicker">Google Search <span className="gs-beta">Beta</span></span>
      <h1 className="standfirst">Which Search Console property is {brand.name}?</h1>
      {googleEmail ? <p className="gs-lede">Connected as <b>{googleEmail}</b>.</p> : null}
      {sitesError ? <p className="note" role="alert">Google didn&apos;t list your properties: {sitesError}</p> : null}
      {sites && sites.length === 0 ? (
        <p className="note" role="status">This Google account has no verified Search Console properties. Verify the site in Search Console, or reconnect with another account.</p>
      ) : null}
      {sites && sites.length > 0 ? (
        <>
          <div className="gs-picker" role="radiogroup" aria-label="Search Console property">
            {sites.map((s, i) => (
              <label key={s.siteUrl}>
                <input type="radio" name="gsc-site" value={s.siteUrl} checked={choice === s.siteUrl} onChange={() => setChoice(s.siteUrl)} />
                <span>{s.siteUrl}</span>
                <small>{s.siteUrl.startsWith("sc-domain:") ? "Domain" : "URL prefix"}{i === 0 && brand.website ? " · best match" : ""}</small>
              </label>
            ))}
          </div>
          <button type="button" className="btn-primary" onClick={save} disabled={busy || !choice}>
            {busy ? "Importing 16 months… about a minute" : "Use this property"}
          </button>
        </>
      ) : null}
      {error ? <p className="note" role="alert">{error}</p> : null}
      <p className="gs-fine"><a href={`/api/brands/${brand.id}/google/connect`}>Use a different Google account</a></p>
    </div>
  );
}

// ── Chart ──────────────────────────────────────────────────────────────────

type Range = 28 | 90 | 480;
type Series = "clicks" | "impressions" | "ai";
type Measure = "both" | Series;

const SERIES: Record<Series, { label: string; unit: string; color: string }> = {
  clicks: { label: "Clicks", unit: "clicks", color: "var(--accent)" },
  impressions: { label: "Impressions", unit: "impressions", color: "var(--accent)" },
  ai: { label: "AI answers", unit: "AI impr.", color: "var(--accent-2)" },
};

const HEADING: Record<Measure, string> = {
  both: "Clicks and impressions per day",
  clicks: "Clicks per day",
  impressions: "Impressions per day",
  ai: "Impressions inside Google's AI answers",
};

/** Round up to a clean axis top whose midpoint is a whole number too. */
function axisMax(values: (number | null)[]): number {
  const raw = Math.max(1, ...values.map((v) => v ?? 0));
  const step = Math.pow(10, Math.floor(Math.log10(raw)));
  const max = Math.ceil(raw / step) * step;
  return max % 2 === 0 ? max : max + 1;
}

function TrendChart({ data, windowStart }: { data: GooglePageData["daily"]; windowStart: string }) {
  const [range, setRange] = useState<Range>(90);
  const [measure, setMeasure] = useState<Measure>("both");
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const hasAi = data.some((d) => d.ai !== null);
  const both = measure === "both";
  const points = useMemo(() => data.slice(-range), [data, range]);

  // Clicks run at a small fraction of impressions, so in the combined view
  // each line gets its own axis: clicks left, impressions right.
  const W = 960, H = 220, m = { t: 14, r: both ? 52 : 12, b: 28, l: 48 };
  const x = (i: number) => m.l + (points.length <= 1 ? 0 : (i * (W - m.l - m.r)) / (points.length - 1));
  const lines = (both ? (["clicks", "impressions"] as const) : [measure]).map((key) => {
    const values = points.map((p) => p[key]);
    const max = axisMax(values);
    const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
    let path = "";
    values.forEach((v, i) => {
      if (v === null) return;
      path += `${path === "" || values[i - 1] === null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    });
    return { key, ...SERIES[key], color: both && key === "impressions" ? "var(--accent-2)" : SERIES[key].color, values, max, y, path };
  });
  const gridlines = [0, 0.5, 1];
  const labelEvery = Math.max(1, Math.round(points.length / 6));
  const windowIdx = points.findIndex((p) => p.date >= windowStart);

  function onMove(e: React.MouseEvent<SVGRectElement>) {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const sx = ((e.clientX - r.left) * W) / r.width;
    const i = Math.round(((sx - m.l) / (W - m.l - m.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  }
  const hp = hover !== null ? points[hover] : null;

  return (
    <section className="gs-block" aria-labelledby="gs-trend-h">
      <div className="gs-block-head">
        <h3 id="gs-trend-h">{HEADING[measure]}</h3>
        <div className="gs-controls">
          <div className="gs-seg" role="group" aria-label="Measure">
            {(["both", "clicks", "impressions", ...(hasAi ? (["ai"] as const) : [])] as Measure[]).map((k) => (
              <button key={k} type="button" aria-pressed={measure === k} onClick={() => setMeasure(k)}>
                {k === "both" ? "Both" : SERIES[k].label}
              </button>
            ))}
          </div>
          <div className="gs-seg" role="group" aria-label="Range">
            {([[28, "28 days"], [90, "3 months"], [480, "16 months"]] as [Range, string][]).map(([r, l]) => (
              <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{l}</button>
            ))}
          </div>
        </div>
      </div>
      {both ? (
        <div className="gs-legend">
          {lines.map((l, i) => (
            <span key={l.key}>
              <svg width="18" height="4" aria-hidden="true"><line x1="0" x2="18" y1="2" y2="2" stroke={l.color} strokeWidth={3} /></svg>
              {l.label} ({i === 0 ? "left" : "right"} scale)
            </span>
          ))}
        </div>
      ) : null}
      <div className="gs-chart">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${HEADING[measure]} over the selected range`}>
          {windowIdx > 0 ? <rect x={x(windowIdx)} y={m.t} width={W - m.r - x(windowIdx)} height={H - m.t - m.b} fill="var(--soft)" /> : null}
          {gridlines.map((g) => {
            const gy = m.t + (1 - g) * (H - m.t - m.b);
            return (
              <g key={g}>
                <line x1={m.l} x2={W - m.r} y1={gy} y2={gy} stroke="var(--line)" />
                {lines.map((l, i) => (
                  <text key={l.key} x={i === 0 ? m.l - 8 : W - m.r + 8} y={gy + 4} textAnchor={i === 0 ? "end" : "start"} className="gs-axis" style={both ? { fill: l.color } : undefined}>
                    {compact(l.max * g)}
                  </text>
                ))}
              </g>
            );
          })}
          {points.map((p, i) => (i % labelEvery === 0 ? <text key={p.date} x={x(i)} y={H - 8} textAnchor="middle" className="gs-axis">{shortDate(p.date)}</text> : null))}
          {lines.map((l) => <path key={l.key} d={l.path} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" />)}
          {hp ? <line x1={x(hover!)} x2={x(hover!)} y1={m.t} y2={H - m.b} stroke="var(--ink)" opacity={0.25} /> : null}
          {hp ? lines.map((l) => {
            const v = l.values[hover!] ?? null;
            return v === null ? null : <circle key={l.key} cx={x(hover!)} cy={l.y(v)} r={4} fill={l.color} stroke="var(--paper)" strokeWidth={2} />;
          }) : null}
          <rect x={m.l} y={0} width={W - m.l - m.r} height={H} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
        </svg>
        {hp ? (
          <div className="gs-tip" style={{ left: `${(x(hover!) / W) * 100}%`, transform: `translate(-${(x(hover!) / W) * 100}%, -110%)` }}>
            {shortDate(hp.date)}
            {lines.map((l) => {
              const v = l.values[hover!] ?? null;
              return <span key={l.key}> · <b>{v === null ? "no data" : `${fmt(v)} ${v === 1 ? l.unit.replace(/s$/, "") : l.unit}`}</b></span>;
            })}
          </div>
        ) : null}
      </div>
      <p className="gs-fine">
        Shaded: the 28 days the numbers above cover.
        {both ? " Each line has its own scale, so compare their shape, not their height." : ""}
        {measure === "ai" ? " Google reports AI answer data from May 18, 2026." : ""}
      </p>
    </section>
  );
}

// ── Insights ───────────────────────────────────────────────────────────────

const KIND_LABEL: Record<string, string> = {
  striking: "Almost on page one",
  dropped: "Lost ranking",
  ai_gap: "Ranks on Google, AI cites a rival",
  ai_absorbed: "Shown in Google's AI answers",
  declining: "Losing ground",
  untracked: "Searches you don't track",
  winnable: "Searches you can win",
  needs_links: "Needs links, not rewording",
};

function Insights({ brandId, insights, trackedPrompts, maxTracked }: { brandId: string; insights: GooglePageData["insights"]; trackedPrompts: string[]; maxTracked: number }) {
  const router = useRouter();
  const [filter, setFilter] = useState<string>("all");
  const [showDone, setShowDone] = useState(false);
  const [states, setStates] = useState<Record<string, string>>(() => Object.fromEntries(insights.map((i) => [i.key, i.status])));
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const kinds = [...new Set(insights.map((i) => i.kind))];
  const visible = insights.filter((i) => (filter === "all" || i.kind === filter) && (showDone || states[i.key] === "open"));
  const doneCount = insights.filter((i) => states[i.key] !== "open").length;

  async function setStatus(key: string, status: "open" | "shipped" | "dismissed") {
    setBusy(key);
    const { ok, json } = await postJson(`/api/brands/${brandId}/actions`, { action_key: key, status });
    setBusy(null);
    if (ok) setStates((s) => ({ ...s, [key]: status }));
    else setMessage(String(json.error ?? "Could not save."));
  }

  async function track(queries: string[]) {
    const room = Math.max(0, maxTracked - trackedPrompts.length);
    const picked = queries.slice(0, room);
    if (picked.length === 0) {
      setMessage(`You already track ${maxTracked} questions, the most a brand can have. Remove one in Settings first.`);
      return;
    }
    setBusy("track");
    let added = 0;
    for (const q of picked) {
      const { ok, json } = await postJson(`/api/brands/${brandId}/prompts`, { question: q });
      if (ok) added++;
      else {
        setMessage(String(json.error ?? "Could not add a question."));
        break;
      }
    }
    setBusy(null);
    if (added > 0) {
      setMessage(`Added ${added} question${added === 1 ? "" : "s"}. The next run shows who AI answers cite for ${added === 1 ? "it" : "them"}.${queries.length > picked.length ? ` ${queries.length - picked.length} didn't fit under the ${maxTracked}-question limit.` : ""}`);
      router.refresh();
    }
  }

  if (insights.length === 0) {
    return <p className="gs-empty">Nothing stands out yet. Insights need a few weeks of impressions; check back after the next sync.</p>;
  }
  return (
    <>
      <div className="gs-filters" role="group" aria-label="Filter">
        <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All {insights.length}</button>
        {kinds.map((k) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {KIND_LABEL[k]} · {insights.filter((i) => i.kind === k).length}
          </button>
        ))}
        {doneCount > 0 ? (
          <button type="button" aria-pressed={showDone} onClick={() => setShowDone((v) => !v)}>Show {doneCount} done or dismissed</button>
        ) : null}
      </div>
      {message ? <p className="note" role="status">{message}</p> : null}
      <ol className="gs-opps">
        {visible.map((i) => {
          const status = states[i.key];
          return (
            <li key={i.key} className={`gs-opp${status !== "open" ? " gs-opp-done" : ""}`}>
              <div>
                <span className={`gs-type${i.kind === "ai_gap" || i.kind === "ai_absorbed" || i.kind === "untracked" ? " gs-type-ai" : ""}`}>{KIND_LABEL[i.kind]}</span>
                <h4>{i.title}</h4>
                <p className="gs-evidence">{i.evidence.map((e) => <span key={e}>{e}</span>)}</p>
                <p className="gs-why">{i.why}</p>
                <ul className="gs-do">{i.todo.map((t) => <li key={t}>{t}</li>)}</ul>
                {i.queries ? (
                  <details className="gs-queries">
                    <summary>See all {i.queries.length} searches</summary>
                    <ul>{i.queries.map((q) => <li key={q}>{q}</li>)}</ul>
                  </details>
                ) : null}
              </div>
              <div className="gs-side">
                <div className={`gs-gain${i.estimate.value.startsWith("−") ? " down" : ""}`}>{i.estimate.value}</div>
                <div className="gs-gain-l">{i.estimate.label}</div>
                {i.kind === "untracked" && i.queries && status === "open" ? (
                  <button type="button" className="btn-primary gs-btn" disabled={busy !== null} onClick={() => track(i.queries!)}>
                    {busy === "track" ? "Adding…" : `Track ${Math.min(i.queries.length, Math.max(0, maxTracked - trackedPrompts.length)) || i.queries.length} as questions`}
                  </button>
                ) : null}
                {status === "open" ? (
                  <>
                    <button type="button" className="gs-btn gs-btn-ghost" disabled={busy !== null} onClick={() => setStatus(i.key, "shipped")}>Mark done</button>
                    <button type="button" className="gs-btn gs-btn-quiet" disabled={busy !== null} onClick={() => setStatus(i.key, "dismissed")}>Dismiss</button>
                  </>
                ) : (
                  <>
                    <p className="gs-status">{status === "shipped" ? "✓ Done" : "Dismissed"}</p>
                    <button type="button" className="gs-btn gs-btn-quiet" disabled={busy !== null} onClick={() => setStatus(i.key, "open")}>Reopen</button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="gs-fine">
        These also appear in the brand&apos;s Actions list. Click estimates use typical click-through rates by position, so treat them as rough sizes,
        not forecasts.
      </p>
    </>
  );
}

// ── Google vs AI ───────────────────────────────────────────────────────────

const VERDICT: Record<string, { label: string; cls: string }> = {
  both: { label: "Winning both", cls: "up" },
  ai_gap: { label: "AI gap: ranks, not cited", cls: "down" },
  seo_gap: { label: "SEO gap: cited, doesn't rank", cls: "flat" },
  neither: { label: "Invisible in both", cls: "down" },
  no_google_match: { label: "No matching Google search", cls: "flat" },
  no_ai_data: { label: "Waiting for first AI run", cls: "flat" },
};

function GoogleVsAi({ rows }: { rows: GooglePageData["googleVsAi"] }) {
  const plotted = rows.filter((r) => r.position !== null && r.brandRate !== null);
  const W = 960, H = 340, m = { t: 20, r: 20, b: 44, l: 56 };
  const x = (p: number) => m.l + (Math.log(Math.max(1, Math.min(40, p))) / Math.log(40)) * (W - m.l - m.r);
  const y = (a: number) => m.t + (1 - a) * (H - m.t - m.b);
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length === 0) return <p className="gs-empty">Track some questions first; this view lines each one up with its closest Google search.</p>;
  return (
    <>
      <div className="gs-block-head">
        <h3>Where Google ranks you, and where AI answers cite you</h3>
        <p className="gs-fine">One point per tracked question with a matching Google search</p>
      </div>
      {plotted.length > 0 ? (
        <div className="gs-chart">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Tracked questions by Google position and AI citation rate">
            <rect x={m.l} y={y(1)} width={x(10) - m.l} height={y(0.3) - y(1)} fill="var(--win)" opacity={0.07} />
            <rect x={m.l} y={y(0.3)} width={x(10) - m.l} height={y(0) - y(0.3)} fill="var(--accent-2)" opacity={0.09} />
            <line x1={x(10)} x2={x(10)} y1={m.t} y2={y(0)} stroke="var(--line)" />
            <line x1={m.l} x2={W - m.r} y1={y(0.3)} y2={y(0.3)} stroke="var(--line)" />
            <line x1={m.l} x2={W - m.r} y1={y(0)} y2={y(0)} stroke="var(--ink)" />
            <text x={m.l + 10} y={m.t + 16} className="gs-quad">WINNING BOTH</text>
            <text x={m.l + 10} y={y(0) - 10} className="gs-quad">AI GAP · RANKS, NOT CITED</text>
            <text x={W - m.r - 10} y={m.t + 16} className="gs-quad" textAnchor="end">SEO GAP · CITED, DOESN&apos;T RANK</text>
            <text x={W - m.r - 10} y={y(0) - 10} className="gs-quad" textAnchor="end">INVISIBLE IN BOTH</text>
            {[1, 3, 10, 20, 40].map((p) => <text key={p} x={x(p)} y={H - 22} className="gs-axis" textAnchor="middle">{p}</text>)}
            <text x={W / 2} y={H - 4} className="gs-axis" textAnchor="middle">Google position of the closest search (left is better)</text>
            {[0, 0.5, 1].map((a) => <text key={a} x={m.l - 8} y={y(a) + 4} className="gs-axis" textAnchor="end">{a * 100}%</text>)}
            <text transform={`translate(14 ${(H - m.b) / 2}) rotate(-90)`} className="gs-axis" textAnchor="middle">AI answers citing you</text>
            {plotted.map((r, i) => {
              const cx = x(r.position!), cy = y(r.brandRate!);
              const leading = !r.leader || r.brandRate! >= r.leader.rate;
              return (
                <g key={r.question} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  {leading
                    ? <circle cx={cx} cy={cy} r={6} fill="var(--accent)" stroke="var(--paper)" strokeWidth={2} />
                    : <rect x={cx - 5.5} y={cy - 5.5} width={11} height={11} fill="var(--accent-2)" stroke="var(--paper)" strokeWidth={2} />}
                  <circle cx={cx} cy={cy} r={14} fill="transparent" />
                </g>
              );
            })}
          </svg>
          {hover !== null && plotted[hover] ? (
            <div className="gs-tip" style={{ left: `${(x(plotted[hover]!.position!) / W) * 100}%`, top: `${(y(plotted[hover]!.brandRate!) / H) * 100}%` }}>
              <b>{plotted[hover]!.question}</b><br />
              Google “{plotted[hover]!.query}” pos. {pos(plotted[hover]!.position)} · AI cites you {pct(plotted[hover]!.brandRate!, 0)}
              {plotted[hover]!.leader ? ` · ${plotted[hover]!.leader!.name} ${pct(plotted[hover]!.leader!.rate, 0)}` : ""}
            </div>
          ) : null}
          <div className="gs-legend">
            <span><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="5" fill="var(--accent)" /></svg>You lead in AI answers</span>
            <span><svg width="12" height="12" aria-hidden><rect x="1" y="1" width="10" height="10" fill="var(--accent-2)" /></svg>A rival is cited more</span>
          </div>
        </div>
      ) : null}
      <table className="gs-table">
        <thead><tr><th>Tracked question → closest Google search</th><th className="n">Google pos.</th><th className="n">AI cites you</th><th className="hide-m">Leader</th><th>Verdict</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.question}>
              <td>{r.question}{r.query ? <><br /><span className="gs-url">“{r.query}” · {r.impressions !== null ? `${fmt(r.impressions)} impr.` : ""}</span></> : null}</td>
              <td className="n">{pos(r.position)}</td>
              <td className="n">{r.brandRate === null ? "–" : pct(r.brandRate, 0)}</td>
              <td className="hide-m">{r.leader ? `${r.leader.name} ${pct(r.leader.rate, 0)}` : "–"}</td>
              <td className={VERDICT[r.verdict]!.cls}>{VERDICT[r.verdict]!.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="gs-callout">
        <span className="kicker">Only openllmrank shows this</span>
        <p>Search Console shows how you do on Google. Your tracked runs show how often AI answers cite you. Side by side, they show where good Google rankings aren&apos;t turning into AI citations, and the reverse.</p>
      </div>
    </>
  );
}

// ── Ask ────────────────────────────────────────────────────────────────────

const STARTERS = [
  "What should we do first to get more traffic?",
  "Why did clicks change this month?",
  "Which pages does Google's AI show but other AI engines don't cite?",
  "Which searches should we track as questions?",
];

function Ask({ brandId }: { brandId: string }) {
  const [history, setHistory] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true);
    setError(null);
    const prior = history.slice(-12);
    setHistory((h) => [...h, { role: "user", content: question }, { role: "assistant", content: "" }]);
    setDraft("");
    try {
      const res = await fetch(`/api/brands/${brandId}/google/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history: prior }),
      });
      if (!res.ok || !res.body) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? "That didn't work. Try again.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line) as { type: string; text?: string; message?: string };
          if (ev.type === "delta" && ev.text) {
            setHistory((h) => {
              const next = h.slice();
              const last = next[next.length - 1]!;
              next[next.length - 1] = { ...last, content: last.content + ev.text };
              return next;
            });
          } else if (ev.type === "error") throw new Error(ev.message ?? "The answer failed.");
        }
      }
    } catch (e) {
      setError((e as Error).message);
      setHistory((h) => (h[h.length - 1]?.content === "" ? h.slice(0, -2) : h));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="gs-ask" aria-labelledby="gs-ask-h">
      <span className="kicker">Ask</span>
      <h3 id="gs-ask-h">Ask about your Google data and AI report</h3>
      {history.length === 0 ? (
        <div className="gs-starters">
          {STARTERS.map((s) => <button key={s} type="button" onClick={() => ask(s)} disabled={busy}>{s}</button>)}
        </div>
      ) : (
        <div className="gs-thread" aria-live="polite">
          {history.map((t, i) => (
            <div key={i} className={`gs-turn gs-turn-${t.role}`}>
              {t.role === "assistant" && !t.content && busy ? <p className="gs-fine">Reading your data…</p> : <AnswerText text={t.content} />}
            </div>
          ))}
        </div>
      )}
      {error ? <p className="note" role="alert">{error}</p> : null}
      <form className="gs-ask-form" onSubmit={(e) => { e.preventDefault(); void ask(draft); }}>
        <label htmlFor="gs-ask-input" className="sr-only">Your question</label>
        <input id="gs-ask-input" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder="e.g. Is ranking on Google helping us get cited by Gemini?" disabled={busy} />
        <button type="submit" className="btn-primary" disabled={busy || !draft.trim()}>{busy ? "Thinking…" : "Ask"}</button>
      </form>
    </section>
  );
}

/** Minimal, safe rendering: paragraphs, bullets and **bold**. No HTML. */
function AnswerText({ text: raw }: { text: string }) {
  const text = stripChatMarkers(raw);
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : <span key={i}>{part}</span>));
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        // A lead-in line followed by bullets ("Do this first:" then "- ...")
        // is a paragraph and a list, not one run-together paragraph.
        const isBullet = (l: string) => /^\s*([-*]|\d+\.)\s+/.test(l);
        const runs: { bullets: boolean; lines: string[] }[] = [];
        for (const l of lines) {
          const last = runs[runs.length - 1];
          if (last && last.bullets === isBullet(l)) last.lines.push(l);
          else runs.push({ bullets: isBullet(l), lines: [l] });
        }
        return runs.map((r, k) =>
          r.bullets ? (
            <ul key={`${i}-${k}`}>{r.lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>)}</ul>
          ) : (
            <p key={`${i}-${k}`}>{inline(r.lines.join("\n"))}</p>
          ),
        );
      })}
    </>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

type Tab = "todo" | "vs" | "ai" | "queries" | "pages";

export function GoogleSearchView(props: Props) {
  const { brand, connection, data } = props;
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(
    (["todo", "vs", "ai", "queries", "pages"] as const).find((t) => t === props.initialTab) ?? "todo",
  );
  const [busy, setBusy] = useState<"sync" | "disconnect" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function sync() {
    setBusy("sync");
    setNotice(null);
    const { ok, json } = await postJson(`/api/brands/${brand.id}/google`, { action: "sync" });
    setBusy(null);
    if (!ok) setNotice(String(json.error ?? "Sync failed."));
    router.refresh();
  }
  async function disconnect() {
    if (!window.confirm("Disconnect Search Console? This deletes the stored Google token and all imported Google data for this brand.")) return;
    setBusy("disconnect");
    await postJson(`/api/brands/${brand.id}/google`, undefined, "DELETE");
    setBusy(null);
    router.refresh();
  }

  const flash = props.flash ? <p className="note" role="alert">{props.flash}</p> : null;

  if (!connection) return <>{flash}<ConnectScreen brand={brand} configured={props.configured} /></>;
  if (connection.status === "pending_property") {
    return <>{flash}<PropertyPicker brand={brand} sites={props.sites} sitesError={props.sitesError} googleEmail={connection.google_email} /></>;
  }

  const banner =
    connection.status === "reconnect" ? (
      <p className="note" role="alert">Google access expired or was revoked, so syncing stopped. <a href={`/api/brands/${brand.id}/google/connect`}>Reconnect</a></p>
    ) : connection.status === "api_disabled" ? (
      <p className="note" role="alert">The Search Console API is turned off in our Google Cloud project. This is a setup problem on our side, not your account.</p>
    ) : null;

  const tools = (
    <p className="gs-tools">
      <button type="button" onClick={sync} disabled={busy !== null || connection.status === "reconnect"}>{busy === "sync" ? "Syncing… about a minute" : "Sync now"}</button>
      <span aria-hidden>·</span>
      <button type="button" onClick={disconnect} disabled={busy !== null}>Disconnect</button>
      {connection.google_email ? <span className="gs-fine"> · {connection.google_email}</span> : null}
    </p>
  );

  if (!data) {
    return (
      <>
        {flash}
        {banner}
        <span className="kicker">Google Search <span className="gs-beta">Beta</span></span>
        <h1 className="standfirst">{connection.last_sync_error ? "The first import didn't finish." : "Importing your Search Console data."}</h1>
        <p className="sub">{connection.last_sync_error ?? `Reading 16 months of ${connection.site_url ?? "your property"}. It takes about a minute.`}</p>
        {notice ? <p className="note" role="alert">{notice}</p> : null}
        {tools}
      </>
    );
  }

  const t = data.totals;
  const clickChange = changePct(t.current.clicks, t.previous.clicks);
  const striking = data.strikingCount;
  const ai = data.aiTotals;
  const tabs: [Tab, string, string | number | null][] = [
    ["todo", "What to do next", data.insights.filter((i) => i.status === "open").length],
    ["vs", "Google vs AI answers", data.googleVsAi.length],
    ...(ai ? ([["ai", "AI Overviews & AI Mode", data.aiPages.length]] as [Tab, string, number][]) : []),
    ["queries", "Queries", data.queries.length],
    ["pages", "Pages", data.pages.length],
  ];

  return (
    <>
      {flash}
      {banner}
      <span className="kicker">Google Search · {shortDate(data.window.current.start)} – {shortDate(data.window.current.end)} <span className="gs-beta">Beta</span></span>
      <h1 className="standfirst">
        {brand.website ? brand.website.replace(/^https?:\/\//, "").replace(/\/.*$/, "") : brand.name} earned <span className="rate">{fmt(t.current.clicks)}</span> clicks from Google
        {clickChange !== null && Math.abs(clickChange) >= 0.01 ? (
          <>, <span className={clickChange > 0 ? "up" : "down"}>{clickChange > 0 ? "up" : "down"} {Math.abs(clickChange * 100).toFixed(0)}%</span></>
        ) : null}
        .{striking > 0 ? <> <em className="gs-em">{striking} {striking === 1 ? "search is" : "searches are"}</em> close to page one or the top three.</> : null}
      </h1>
      <p className="sub">
        From Search Console for <b>{connection.site_url}</b>, compared with the previous 28 days. Google holds back the last 2–3 days. Synced {longDate(data.syncedAt)}.
      </p>
      {notice ? <p className="note" role="alert">{notice}</p> : null}
      {data.warnings.length > 0 ? <p className="gs-fine">Partly imported: {data.warnings.join("; ")}</p> : null}
      {tools}

      <section className="gs-stats" aria-label="Last 28 days">
        <div className="gs-stat"><div className="gs-stat-l">Clicks</div><div className="gs-stat-v">{fmt(t.current.clicks)}</div><Delta cur={t.current.clicks} prev={t.previous.clicks} kind="count" /></div>
        <div className="gs-stat"><div className="gs-stat-l">Impressions</div><div className="gs-stat-v">{compact(t.current.impressions)}</div><Delta cur={t.current.impressions} prev={t.previous.impressions} kind="count" /></div>
        <div className="gs-stat"><div className="gs-stat-l">Click-through rate</div><div className="gs-stat-v">{pct(t.current.ctr)}</div><Delta cur={t.current.ctr} prev={t.previous.ctr} kind="ctr" /></div>
        <div className="gs-stat"><div className="gs-stat-l">Average position</div><div className="gs-stat-v">{pos(t.current.position)}</div><Delta cur={t.current.position} prev={t.previous.position} kind="position" /></div>
      </section>
      {data.branded ? (
        <p className="gs-fine">
          Google&apos;s own split: {fmt(data.branded.current.nonBranded.clicks)} clicks from searches that don&apos;t name you, {fmt(data.branded.current.branded.clicks)} from ones that do.
        </p>
      ) : null}

      {ai ? (
        <section className="gs-ai" aria-labelledby="gs-ai-h">
          <span className="kicker gs-kicker-ai">Inside Google&apos;s AI answers</span>
          <h3 id="gs-ai-h">
            AI Overviews &amp; AI Mode showed your pages <span className="rate">{compact(ai.current.impressions)}</span> times. <span className="rate">{fmt(ai.current.clicks)}</span> of those turned into clicks.
          </h3>
          <p className="gs-fine">Google reports this separately (Search Console&apos;s generative AI data, from May 18, 2026). It covers pages, not searches, and has no position.</p>
          <div className="gs-stats gs-stats-3">
            <div className="gs-stat"><div className="gs-stat-l">AI impressions</div><div className="gs-stat-v">{compact(ai.current.impressions)}</div><Delta cur={ai.current.impressions} prev={ai.previous.impressions} kind="count" /></div>
            <div className="gs-stat"><div className="gs-stat-l">AI clicks</div><div className="gs-stat-v">{fmt(ai.current.clicks)}</div><Delta cur={ai.current.clicks} prev={ai.previous.clicks} kind="count" /></div>
            <div className="gs-stat"><div className="gs-stat-l">Share of all impressions</div><div className="gs-stat-v">{t.current.impressions > 0 ? pct(ai.current.impressions / t.current.impressions, 0) : "–"}</div><div className="delta flat">AI click-through {pct(ai.current.ctr)}</div></div>
          </div>
        </section>
      ) : null}

      <TrendChart data={data.daily} windowStart={data.window.current.start} />

      <section className="gs-block" aria-labelledby="gs-moved-h">
        <h3 id="gs-moved-h" className="gs-h3">What moved</h3>
        <div className="gs-moved">
          <MovedList title="Gained" cls="up" rows={data.moved.gained.map((r) => [r.label, `+${fmt(r.delta)}`])} />
          <MovedList title="Lost" cls="down" rows={data.moved.lost.map((r) => [r.label, `−${fmt(-r.delta)}`])} />
          <MovedList title="New this week" cls="" rows={data.emerging.map((e) => [e.query, `${fmt(e.impressions)} impr.`])} />
        </div>
      </section>

      <nav className="ws-tabs" role="tablist" aria-label="Google Search sections">
        {tabs.map(([id, label, count]) => (
          <button key={id} type="button" role="tab" className="ws-tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label} {count !== null ? <span className="ws-tab-count">{count}</span> : null}
          </button>
        ))}
      </nav>

      {tab === "todo" ? <Insights brandId={brand.id} insights={data.insights} trackedPrompts={props.trackedPrompts} maxTracked={props.maxTracked} /> : null}
      {tab === "vs" ? (data.hasAiReport ? <GoogleVsAi rows={data.googleVsAi} /> : <p className="gs-empty">This view needs a finished AI run. Once your first report lands, each tracked question shows up here next to its closest Google search.</p>) : null}
      {tab === "ai" ? (
        <>
          <table className="gs-table">
            <thead><tr><th>Page</th><th className="n">AI impr.</th><th className="n">AI clicks</th><th className="n hide-m">Share of page&apos;s impr.</th><th className="hide-m">Cited in your AI runs</th></tr></thead>
            <tbody>
              {data.aiPages.map((r) => (
                <tr key={r.url}>
                  <td><a href={r.url} target="_blank" rel="noreferrer">{r.page}</a></td>
                  <td className="n">{fmt(r.impressions)}{r.prevImpressions !== null ? <span className="gs-url"> vs {fmt(r.prevImpressions)}</span> : null}</td>
                  <td className="n">{fmt(r.clicks)}</td>
                  <td className="n hide-m">{pct(r.share, 0)}</td>
                  <td className="hide-m">{r.citedRate === null ? "–" : r.citedRate > 0 ? <span className="up">Yes · {pct(r.citedRate, 0)} of answers</span> : <span className="down">No: reach gap</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="gs-callout">
            <span className="kicker">How to read this</span>
            <p>A page Google&apos;s AI shows often but your tracked AI answers never cite has a reach problem: get it onto the third-party pages those engines use. A page cited everywhere with few clicks is doing its job as a source, so judge it by branded searches and signups, not clicks.</p>
          </div>
        </>
      ) : null}
      {tab === "queries" ? (
        <table className="gs-table">
          <thead><tr><th>Search</th><th className="n">Clicks</th><th className="n hide-m">Before</th><th className="n">Impr.</th><th className="n hide-m">CTR</th><th className="n">Pos.</th><th className="hide-m">Flags</th></tr></thead>
          <tbody>
            {data.queries.map((q) => (
              <tr key={q.query}>
                <td>{q.query}</td>
                <td className="n">{fmt(q.clicks)}</td>
                <td className="n hide-m">{q.prevClicks === null ? "–" : fmt(q.prevClicks)}</td>
                <td className="n">{fmt(q.impressions)}</td>
                <td className="n hide-m">{q.impressions > 0 ? pct(q.clicks / q.impressions) : "–"}</td>
                <td className="n">{pos(q.position)}</td>
                <td className="hide-m">{q.flags.map((f) => <span key={f} className={`gs-pill gs-pill-${f}`}>{f === "striking" ? "Close to top" : f === "question" ? "Question" : f === "branded" ? "Branded" : "New"}</span>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {tab === "pages" ? (
        <table className="gs-table">
          <thead><tr><th>Page</th><th className="n">Clicks</th><th className="n hide-m">Before</th><th className="n">Impr.</th><th className="n">Pos.</th>{ai ? <th className="n hide-m">AI impr.</th> : null}<th className="hide-m">Cited in AI runs</th></tr></thead>
          <tbody>
            {data.pages.map((p) => (
              <tr key={p.url}>
                <td><a href={p.url} target="_blank" rel="noreferrer">{p.page}</a></td>
                <td className="n">{fmt(p.clicks)}</td>
                <td className="n hide-m">{p.prevClicks === null ? "–" : fmt(p.prevClicks)}</td>
                <td className="n">{fmt(p.impressions)}</td>
                <td className="n">{pos(p.position)}</td>
                {ai ? <td className="n hide-m">{p.aiImpressions === null ? "–" : fmt(p.aiImpressions)}</td> : null}
                <td className="hide-m">{p.citedRate === null ? "–" : p.citedRate > 0 ? <span className="up">{pct(p.citedRate, 0)}</span> : <span className="flat">No</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {props.chatEnabled ? <Ask brandId={brand.id} /> : null}
    </>
  );
}

function MovedList({ title, cls, rows }: { title: string; cls: string; rows: [string, string][] }) {
  return (
    <div>
      <p className={`gs-moved-l ${cls}`}>{title}</p>
      {rows.length === 0 ? <p className="gs-fine">Nothing notable.</p> : (
        <ol>{rows.map(([k, v]) => <li key={k}><span title={k}>{k}</span><b className={cls}>{v}</b></li>)}</ol>
      )}
    </div>
  );
}
