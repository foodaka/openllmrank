"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { describeFinding } from "@openllmrank/crawl/describe";
import type {
  ActionBucket,
  ActionItem,
  PromptIntent,
  QuestionSummary,
  SourceCategory,
  SourceSummary,
} from "openllmrank/src/core/insights";
import type {
  ActionStateMap,
  BrandAnnotation,
  BrandWorkspaceData,
} from "@/lib/workspace-data";

type TabId = "overview" | "sources" | "questions" | "actions" | "health";

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Gemini",
  perplexity: "Perplexity",
  xai: "xAI Grok",
};

const PROVIDER_SHORT: Record<string, string> = {
  openai: "OAI",
  anthropic: "Cld",
  google: "Gem",
  perplexity: "Perp",
  xai: "Grok",
};

const SOURCE_CATEGORY_LABELS: Record<SourceCategory, string> = {
  editorial: "Editorial & listicles",
  review: "Review marketplaces",
  competitor: "Competitor sites",
  community: "Community",
  own: "Your site",
};

const SOURCE_CATEGORY_COLORS: Record<SourceCategory, string> = {
  editorial: "#b86b2b",
  review: "#376b5b",
  competitor: "#9f3a21",
  community: "#756c60",
  own: "#476f53",
};

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function renderHighlightedProse(
  text: string,
  brandName: string,
  leaderName?: string | null,
): ReactNode {
  const names = [brandName, leaderName].filter((v): v is string => Boolean(v && v.length >= 2));
  const paragraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const escaped = names
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = escaped.length > 0 ? new RegExp(`(${escaped.join("|")})`, "gi") : null;

  return paragraphs.map((para, pIdx) => {
    const clean = para.replace(/\*\*([^*]+)\*\*/g, "$1");
    if (!re) return <p key={pIdx}>{clean}</p>;
    const parts = clean.split(re);
    return (
      <p key={pIdx}>
        {parts.map((part, i) => {
          if (part.toLowerCase() === brandName.toLowerCase()) {
            return (
              <mark key={i} className="ws-mark-own">
                {part}
              </mark>
            );
          }
          if (leaderName && part.toLowerCase() === leaderName.toLowerCase()) {
            return (
              <mark key={i} className="ws-mark-comp">
                {part}
              </mark>
            );
          }
          return <span key={i}>{part}</span>;
        })}
      </p>
    );
  });
}

export function BrandWorkspace(props: {
  brandId: string;
  brandName: string;
  brandWebsite: string | null;
  latestJobId: string;
  latestDateLabel: string;
  runsCount: number;
  providerEntries: Array<[string, number]>;
  workspace: BrandWorkspaceData;
  overviewHeroSlot: ReactNode;
  trendSlot: ReactNode;
  rateBarsSlot: ReactNode;
  footerControlsSlot: ReactNode;
}) {
  const { workspace } = props;
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("overview");

  // Annotations state
  const [annotations, setAnnotations] = useState<BrandAnnotation[]>(workspace.annotations);
  const [annInput, setAnnInput] = useState("");
  const [annBusy, setAnnBusy] = useState(false);
  const [annError, setAnnError] = useState<string | null>(null);

  // Action states
  const [actionStates, setActionStates] = useState<ActionStateMap>(workspace.actionStates);
  const [actionFilter, setActionFilter] = useState<"all" | ActionBucket>("all");
  const [openPromptKey, setOpenPromptKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);

  // Untracked competitors 1-click tracking
  const [addedUntracked, setAddedUntracked] = useState<Record<string, boolean>>({});
  const [untrackedBusy, setUntrackedBusy] = useState<string | null>(null);
  const [untrackedError, setUntrackedError] = useState<string | null>(null);

  // Sources filter & active verification
  const [sourceFilter, setSourceFilter] = useState<"all" | "missing" | SourceCategory>("all");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);

  // Questions filter & per-question provider/sample selection
  const [intentFilter, setIntentFilter] = useState<"all" | PromptIntent>("all");
  const [qSearch, setQSearch] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<Record<string, string>>({});
  const [selectedSample, setSelectedSample] = useState<Record<string, number>>({});

  // Site health crawl trigger
  const [crawlTriggerMsg, setCrawlTriggerMsg] = useState<string | null>(null);
  const [crawlTriggerBusy, setCrawlTriggerBusy] = useState(false);
  const [crawlPromptCopied, setCrawlPromptCopied] = useState(false);

  const missingSourcesCount = workspace.sourceAnatomy.topSources.filter(
    (s) => s.status === "missing",
  ).length;
  const openActionsCount = workspace.actions.filter(
    (a) => actionStates[a.key]?.status !== "shipped" && actionStates[a.key]?.status !== "dismissed",
  ).length;
  const crawlIssuesCount = workspace.crawlHealth?.headlineCount ?? 0;

  async function handleAddAnnotation(e: React.FormEvent) {
    e.preventDefault();
    const label = annInput.trim();
    if (!label || annBusy) return;
    setAnnBusy(true);
    setAnnError(null);
    try {
      const res = await fetch(`/api/brands/${props.brandId}/annotations`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label }),
      });
      const body = (await res.json()) as { annotation?: BrandAnnotation; error?: string };
      if (!res.ok || !body.annotation) {
        setAnnError(body.error ?? "Could not save annotation.");
      } else {
        setAnnotations((cur) => [...cur, body.annotation!]);
        setAnnInput("");
      }
    } catch {
      setAnnError("Network error saving annotation.");
    } finally {
      setAnnBusy(false);
    }
  }

  async function handleDeleteAnnotation(id: string) {
    try {
      const res = await fetch(
        `/api/brands/${props.brandId}/annotations?id=${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setAnnotations((cur) => cur.filter((a) => a.id !== id));
      }
    } catch {
      // Ignore transient failure
    }
  }

  async function handleToggleAction(action: ActionItem) {
    const current = actionStates[action.key]?.status ?? "open";
    const nextStatus = current === "shipped" ? "open" : "shipped";
    setActionBusyKey(action.key);
    try {
      const res = await fetch(`/api/brands/${props.brandId}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_key: action.key,
          status: nextStatus,
          // Google Search (beta) actions carry search queries; annotations are
          // visible to every account member, so log a generic label for them.
          log_annotation_label:
            nextStatus === "shipped"
              ? action.key.startsWith("gsc:") ? "Shipped a Google Search fix" : action.title.slice(0, 180)
              : undefined,
        }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        annotation?: BrandAnnotation | null;
      };
      if (res.ok && body.ok) {
        setActionStates((cur) => ({
          ...cur,
          [action.key]: {
            status: nextStatus,
            shipped_at: nextStatus === "shipped" ? new Date().toISOString() : null,
          },
        }));
        if (body.annotation) {
          setAnnotations((cur) => [...cur, body.annotation!]);
        }
      }
    } finally {
      setActionBusyKey(null);
    }
  }

  async function handleTrackUntracked(name: string) {
    if (untrackedBusy) return;
    setUntrackedBusy(name);
    setUntrackedError(null);
    try {
      const res = await fetch(`/api/brands/${props.brandId}/competitors`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        setUntrackedError(body.error ?? "Could not add competitor.");
      } else {
        setAddedUntracked((cur) => ({ ...cur, [name]: true }));
      }
    } catch {
      setUntrackedError("Network error adding competitor.");
    } finally {
      setUntrackedBusy(null);
    }
  }

  async function handleVerifySources() {
    if (verifyBusy) return;
    setVerifyBusy(true);
    setVerifyMsg(null);
    try {
      const res = await fetch(`/api/brands/${props.brandId}/verify-sources`, { method: "POST" });
      const body = (await res.json()) as {
        ok?: boolean;
        checked?: number;
        verifiedPresent?: number;
        verifiedAbsent?: number;
        unverifiable?: number;
        error?: string;
      };
      if (!res.ok || !body.ok) {
        setVerifyMsg(body.error ?? "Could not verify third-party pages.");
      } else if (!body.checked) {
        setVerifyMsg("No fetchable third-party page URLs found in this run.");
      } else {
        setVerifyMsg(
          `Verified ${body.checked} pages: ${body.verifiedPresent ?? 0} already mention ${props.brandName}, ${body.verifiedAbsent ?? 0} confirmed missing, ${body.unverifiable ?? 0} blocked/unreadable.`,
        );
        router.refresh();
      }
    } catch {
      setVerifyMsg("Network error verifying source pages.");
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleTriggerCrawl() {
    if (crawlTriggerBusy) return;
    setCrawlTriggerBusy(true);
    setCrawlTriggerMsg(null);
    try {
      const res = await fetch(`/api/brands/${props.brandId}/crawl`, { method: "POST" });
      const body = (await res.json()) as { ok?: boolean; error?: string; reused?: boolean };
      if (!res.ok || !body.ok) {
        setCrawlTriggerMsg(body.error ?? "Could not start crawl check.");
      } else {
        setCrawlTriggerMsg(
          body.reused
            ? "A crawl check for this domain is already running. Refresh in a minute to view results."
            : "Fresh crawl check queued. Results usually land within 60 seconds — refresh to see findings.",
        );
      }
    } catch {
      setCrawlTriggerMsg("Network error starting crawl check.");
    } finally {
      setCrawlTriggerBusy(false);
    }
  }

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback: prompt block stays visible for manual copy
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
  }

  const filteredSources: SourceSummary[] = workspace.sourceAnatomy.topSources.filter((s) => {
    if (sourceFilter === "all") return true;
    if (sourceFilter === "missing") return s.status === "missing";
    return s.category === sourceFilter;
  });

  const filteredQuestions: QuestionSummary[] = workspace.questions.filter((q) => {
    if (intentFilter !== "all" && q.intent !== intentFilter) return false;
    const query = qSearch.trim().toLowerCase();
    if (!query) return true;
    return (
      q.promptText.toLowerCase().includes(query) ||
      (q.leader?.name.toLowerCase().includes(query) ?? false)
    );
  });

  const filteredActions = workspace.actions.filter(
    (a) => actionFilter === "all" || a.bucket === actionFilter,
  );

  return (
    <div className="ws-root">
      <nav className="ws-tabs" role="tablist" aria-label="Brand workspace sections">
        <button
          type="button"
          role="tab"
          className="ws-tab"
          aria-selected={tab === "overview"}
          onClick={() => setTab("overview")}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          className="ws-tab"
          aria-selected={tab === "sources"}
          onClick={() => setTab("sources")}
        >
          Sources &amp; Outreach
          {missingSourcesCount > 0 && (
            <span className="ws-tab-count">{missingSourcesCount} gaps</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          className="ws-tab"
          aria-selected={tab === "questions"}
          onClick={() => setTab("questions")}
        >
          Questions &amp; Evidence
          <span className="ws-tab-count">{workspace.questions.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          className="ws-tab"
          aria-selected={tab === "actions"}
          onClick={() => setTab("actions")}
        >
          Action Plan
          <span className="ws-tab-count">{openActionsCount} open</span>
        </button>
        <button
          type="button"
          role="tab"
          className="ws-tab"
          aria-selected={tab === "health"}
          onClick={() => setTab("health")}
        >
          Site Health
          {crawlIssuesCount > 0 && (
            <span className="ws-tab-count ws-tab-count-warn">{crawlIssuesCount} issues</span>
          )}
        </button>
      </nav>

      {/* ==================== TAB 1: OVERVIEW ==================== */}
      {tab === "overview" && (
        <section role="tabpanel" aria-label="Overview">
          {props.overviewHeroSlot}

          <div className="ws-ledger" aria-label="Unified visibility metrics">
            <div className="ws-ledger-cell">
              <span className="ws-ledger-label">Answer citation rate</span>
              <strong className="ws-ledger-value">{pct(workspace.headline.answerCitationRate)}</strong>
              <span className="ws-ledger-note">
                {workspace.headline.citedSamples}/{workspace.headline.samplesTotal} answers
              </span>
            </div>
            <div className="ws-ledger-cell">
              <span className="ws-ledger-label">Named in the answer</span>
              <strong className="ws-ledger-value">{pct(workspace.headline.namedInAnswerRate)}</strong>
              <span className="ws-ledger-note">
                {workspace.headline.namedSamples} named you; {workspace.headline.sourceOnlySamples} only in sources
              </span>
            </div>
            <div className="ws-ledger-cell">
              <span className="ws-ledger-label">Prompt coverage</span>
              <strong className="ws-ledger-value">
                {workspace.headline.promptsCited} / {workspace.headline.promptsTotal}
              </strong>
              <span className="ws-ledger-note">Questions cited at least once</span>
            </div>
            <div className="ws-ledger-cell">
              <span className="ws-ledger-label">Share of voice</span>
              <strong className="ws-ledger-value">{pct(workspace.headline.shareOfVoice)}</strong>
              <span className="ws-ledger-note">
                vs {workspace.trackedCompetitors.length} tracked rivals
              </span>
            </div>
            <div className="ws-ledger-cell">
              <span className="ws-ledger-label">Site health</span>
              <strong
                className="ws-ledger-value"
                style={{ color: crawlIssuesCount > 0 ? "var(--loss)" : "var(--win)" }}
              >
                {workspace.crawlHealth ? (crawlIssuesCount > 0 ? crawlIssuesCount : "OK") : "—"}
              </strong>
              <span className="ws-ledger-note">
                <button
                  type="button"
                  className="btn-text ws-inline-link"
                  onClick={() => setTab("health")}
                >
                  {workspace.crawlHealth
                    ? crawlIssuesCount > 0
                      ? `${crawlIssuesCount} crawl issue${crawlIssuesCount === 1 ? "" : "s"} →`
                      : "Crawl paths healthy →"
                    : "Run crawl check →"}
                </button>
              </span>
            </div>
          </div>

          {props.trendSlot}

          {/* Weekly Rival Notes — Citation Diffs since previous run */}
          {workspace.rivalNotes.comparedToRun &&
            (workspace.rivalNotes.newCompetitorPages.length > 0 ||
              workspace.rivalNotes.newThirdPartyGains.length > 0 ||
              workspace.rivalNotes.competitorMovers.length > 0) && (
              <div className="ws-rival-notes" aria-label="Rival notes since last run">
                <div className="section-head">
                  <span className="kicker" style={{ color: "var(--accent-2)" }}>
                    Rival notes · Since last run
                  </span>
                  <span className="brand-meta">
                    {workspace.rivalNotes.newCompetitorPages.length} new rival page
                    {workspace.rivalNotes.newCompetitorPages.length === 1 ? "" : "s"} ·{" "}
                    {workspace.rivalNotes.newThirdPartyGains.length} new 3rd-party gain
                    {workspace.rivalNotes.newThirdPartyGains.length === 1 ? "" : "s"}
                  </span>
                </div>

                {workspace.rivalNotes.competitorMovers.length > 0 && (
                  <div className="ws-rival-movers">
                    {workspace.rivalNotes.competitorMovers.map((m) => (
                      <span
                        key={m.name}
                        className={`ws-tag ${m.deltaPts > 0 ? "ws-tag-loss" : "ws-tag-win"}`}
                      >
                        {m.name} {m.deltaPts > 0 ? `+${m.deltaPts}` : m.deltaPts} pts (
                        {pct(m.previousRate)} → {pct(m.latestRate)})
                      </span>
                    ))}
                  </div>
                )}

                <ul className="ws-rival-list">
                  {workspace.rivalNotes.newCompetitorPages.map((page) => (
                    <li key={page.url} className="ws-rival-item">
                      <div>
                        <strong>{page.competitor}</strong>{" "}
                        {page.isComparisonPage && (
                          <span className="ws-tag ws-tag-warn" style={{ marginRight: 6 }}>
                            /vs/ comparison
                          </span>
                        )}
                        <a href={page.url} target="_blank" rel="noopener noreferrer">
                          {page.domain}
                          {page.displayPath === "/" ? "" : page.displayPath} ↗
                        </a>
                      </div>
                      <span className="muted ws-small">
                        Newly cited by {page.providers.map((p) => PROVIDER_LABELS[p] ?? p).join(", ")} (
                        {page.answersCiting} answer{page.answersCiting === 1 ? "" : "s"})
                      </span>
                    </li>
                  ))}
                  {workspace.rivalNotes.newThirdPartyGains.map((src) => (
                    <li key={src.url} className="ws-rival-item">
                      <div>
                        <span className="ws-tag ws-tag-muted" style={{ marginRight: 6 }}>
                          {SOURCE_CATEGORY_LABELS[src.category]}
                        </span>
                        <a href={src.url} target="_blank" rel="noopener noreferrer">
                          {src.domain}
                          {src.displayPath === "/" ? "" : src.displayPath} ↗
                        </a>
                      </div>
                      <span className="muted ws-small">
                        Cites {src.competitorsPresent.join(", ")} without {props.brandName} ·{" "}
                        {src.providers.map((p) => PROVIDER_LABELS[p] ?? p).join(", ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

          {/* Action / Change Annotations Timeline */}
          <div className="ws-annotations">
            <div className="section-head">
              <span className="kicker">Change log &amp; attribution</span>
              <span className="brand-meta">
                Track what you shipped so you can verify what moves citation rate
              </span>
            </div>
            {annotations.length > 0 ? (
              <ul className="ws-ann-list">
                {annotations.map((ann) => (
                  <li key={ann.id} className="ws-ann-item">
                    <div>
                      <span className="ws-ann-date">{shortDate(ann.annotated_at)}</span>{" "}
                      <span>{ann.label}</span>
                    </div>
                    <button
                      type="button"
                      className="btn-text ws-ann-del"
                      onClick={() => handleDeleteAnnotation(ann.id)}
                      aria-label={`Remove annotation ${ann.label}`}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted ws-small">
                No changes logged yet. Add a note whenever you ship a comparison page, fix crawl issues, or update review listings.
              </p>
            )}
            <form className="ws-ann-form" onSubmit={handleAddAnnotation}>
              <input
                type="text"
                value={annInput}
                onChange={(e) => setAnnInput(e.target.value)}
                placeholder="e.g. Shipped /vs-competitor comparison page or updated G2 profile"
                maxLength={200}
                disabled={annBusy}
              />
              <button
                type="submit"
                className="ws-btn-secondary"
                disabled={annBusy || !annInput.trim()}
              >
                {annBusy ? "Saving…" : "+ Log change"}
              </button>
            </form>
            {annError && (
              <p className="ws-error" role="alert">
                {annError}
              </p>
            )}
          </div>

          <hr className="rule" />

          <div className="ws-two-col">
            <div>
              <div className="section-head">
                <span className="kicker">Where you stand</span>
                <span className="brand-meta">
                  Share of voice {pct(workspace.headline.shareOfVoice)}
                </span>
              </div>
              {props.rateBarsSlot}

              {workspace.untrackedBrands.length > 0 && (
                <div className="ws-callout">
                  <span className="kicker" style={{ color: "var(--accent-2)" }}>
                    Untracked competitors detected
                  </span>
                  <p className="muted ws-small" style={{ marginTop: 6 }}>
                    These brands appeared in bold recommendation lists across your answers but are not in your competitor list yet.
                  </p>
                  <div className="ws-untracked-list">
                    {workspace.untrackedBrands.map((u) => {
                      const added = Boolean(addedUntracked[u.name]);
                      return (
                        <div key={u.name} className="ws-untracked-row">
                          <div>
                            <strong>{u.name}</strong>{" "}
                            <span className="muted ws-small">
                              · {pct(u.rate)} of answers ({u.prompts} question
                              {u.prompts === 1 ? "" : "s"})
                            </span>
                          </div>
                          <button
                            type="button"
                            className="ws-btn-secondary"
                            disabled={added || untrackedBusy === u.name}
                            onClick={() => handleTrackUntracked(u.name)}
                          >
                            {added
                              ? "Tracked for next run ✓"
                              : untrackedBusy === u.name
                                ? "Adding…"
                                : "+ Track competitor"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  {untrackedError && (
                    <p className="ws-error" role="alert">
                      {untrackedError}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div>
              <span className="kicker">By provider</span>
              <div className="providers">
                {props.providerEntries.map(([id, rate]) => (
                  <div className="provider" key={id}>
                    <span className="provider-name">{PROVIDER_LABELS[id] ?? id}</span>
                    <span className="provider-rate">{pct(rate)}</span>
                  </div>
                ))}
              </div>

              {workspace.sourceAnatomy.totalUrls > 0 && (
                <div className="ws-callout" style={{ marginTop: 28 }}>
                  <span className="kicker">Citation sources snapshot</span>
                  <p style={{ margin: "8px 0 10px", fontSize: 15 }}>
                    Across <strong>{workspace.sourceAnatomy.totalUrls}</strong> retrieved URLs,{" "}
                    <strong>{pct(workspace.sourceAnatomy.thirdPartyShare)}</strong> were third-party sites (review marketplaces, listicles, and communities).
                  </p>
                  <button
                    type="button"
                    className="btn-text ws-inline-link"
                    onClick={() => setTab("sources")}
                  >
                    Inspect top cited pages &amp; outreach gaps →
                  </button>
                </div>
              )}
            </div>
          </div>

          <hr className="rule" />

          <p className="brand-footer-links">
            <Link href={`/reports/${props.latestJobId}`}>
              Read the standalone {props.latestDateLabel} HTML report →
            </Link>
            {"  ·  "}
            <Link href={`/dashboard/${props.brandId}/runs`}>
              All {props.runsCount} run{props.runsCount === 1 ? "" : "s"}
            </Link>
            {"  ·  "}
            <Link href={`/dashboard/${props.brandId}/questions`}>
              Question research
            </Link>
          </p>
          {props.footerControlsSlot}
        </section>
      )}

      {/* ==================== TAB 2: SOURCES & OUTREACH ==================== */}
      {tab === "sources" && (
        <section role="tabpanel" aria-label="Sources and outreach">
          <span className="kicker">
            Citation anatomy · {workspace.sourceAnatomy.totalUrls} retrieved URLs across{" "}
            {workspace.sourceAnatomy.uniqueDomains} domains
          </span>
          <h2 className="ws-heading">
            {workspace.sourceAnatomy.totalUrls > 0
              ? `${pct(workspace.sourceAnatomy.thirdPartyShare)} of the pages AI read were third-party sites.`
              : "No grounded web URLs were captured in this run."}
          </h2>
          <p className="sub">
            AI engines ground recommendations on review marketplaces, editorial listicles, and community threads — not just vendor homepages. Click any cited page to see which engines read it and how to appear there.
          </p>

          {workspace.sourceAnatomy.totalUrls > 0 && (
            <>
              <div className="ws-mix-bar" role="img" aria-label="Source category mix">
                {(["editorial", "review", "competitor", "community", "own"] as SourceCategory[]).map(
                  (cat) => {
                    const share = workspace.sourceAnatomy.categoryShares[cat];
                    if (share <= 0) return null;
                    return (
                      <span
                        key={cat}
                        style={{
                          width: `${(share * 100).toFixed(1)}%`,
                          background: SOURCE_CATEGORY_COLORS[cat],
                        }}
                        title={`${SOURCE_CATEGORY_LABELS[cat]}: ${pct(share)}`}
                      />
                    );
                  },
                )}
              </div>
              <div className="ws-mix-legend">
                {(["editorial", "review", "competitor", "community", "own"] as SourceCategory[]).map(
                  (cat) => (
                    <span key={cat}>
                      <span
                        className="ws-dot"
                        style={{ background: SOURCE_CATEGORY_COLORS[cat] }}
                      />
                      {SOURCE_CATEGORY_LABELS[cat]}{" "}
                      <strong>{pct(workspace.sourceAnatomy.categoryShares[cat])}</strong>
                    </span>
                  ),
                )}
              </div>

              <div className="ws-verify-bar">
                <div className="ws-small muted">
                  {workspace.verifiedSourcesCount > 0 ? (
                    <>
                      <strong>{workspace.verifiedSourcesCount}</strong> top third-party page
                      {workspace.verifiedSourcesCount === 1 ? "" : "s"} actively verified against live HTML.
                    </>
                  ) : (
                    <>
                      Presence is inferred from citation metadata until pages are fetched. Verify top pages to confirm whether {props.brandName} appears in the article body.
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="ws-btn-secondary"
                  disabled={verifyBusy}
                  onClick={handleVerifySources}
                >
                  {verifyBusy
                    ? "Scanning live pages…"
                    : workspace.verifiedSourcesCount > 0
                      ? "Re-verify top pages"
                      : "Verify top 3rd-party pages"}
                </button>
              </div>
              {verifyMsg && (
                <p className="ws-small" style={{ marginBottom: 14, color: "var(--accent)" }}>
                  {verifyMsg}
                </p>
              )}

              <div className="ws-filters">
                {(
                  [
                    ["all", `All top pages (${workspace.sourceAnatomy.topSources.length})`],
                    ["missing", `Missing ${props.brandName} (${missingSourcesCount})`],
                    ["review", "Review sites"],
                    ["editorial", "Editorial & listicles"],
                    ["community", "Community"],
                    ["competitor", "Competitor sites"],
                    ["own", "Your site"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="ws-pill"
                    aria-pressed={sourceFilter === key}
                    onClick={() => setSourceFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {filteredSources.length === 0 ? (
                <p className="muted">No sources match this filter.</p>
              ) : (
                <div className="ws-list">
                  {filteredSources.map((src) => {
                    const vState = src.verification?.state;
                    const badgeCls =
                      src.status === "missing"
                        ? "ws-tag-loss"
                        : src.status === "own" || src.status === "present"
                          ? "ws-tag-win"
                          : "ws-tag-warn";
                    const statusLabel =
                      src.status === "own"
                        ? "Your site"
                        : src.status === "competitor"
                          ? "Competitor site"
                          : vState === "verified_present"
                            ? "Verified on page ✓"
                            : vState === "verified_absent"
                              ? "Confirmed missing"
                              : vState === "unverifiable"
                                ? "Not in metadata · Blocked"
                                : src.status === "present"
                                  ? "Present"
                                  : "Not in metadata";
                    return (
                      <details key={src.key} className="ws-source-row">
                        <summary className="ws-source-head">
                          <div style={{ minWidth: 0 }}>
                            <span className="ws-source-domain">
                              {src.domain}{" "}
                              <span className="ws-tag ws-tag-muted">
                                {SOURCE_CATEGORY_LABELS[src.category]}
                              </span>
                            </span>
                            <span className="ws-source-path">{src.displayPath}</span>
                          </div>
                          <div className="ws-num">
                            <strong>{src.answersCiting}</strong>{" "}
                            <span className="muted">/ {src.totalAnswers}</span>
                          </div>
                          <div className="ws-small">
                            {src.competitorsPresent.length > 0
                              ? src.competitorsPresent.join(", ")
                              : "—"}
                          </div>
                          <div>
                            <span className={`ws-tag ${badgeCls}`}>{statusLabel}</span>
                          </div>
                        </summary>
                        <div className="ws-source-detail">
                          {src.verification && (
                            <p>
                              <strong>Live page check:</strong>{" "}
                              {vState === "verified_present"
                                ? `Confirmed ${props.brandName} appears in the fetched page body (HTTP ${src.verification.httpStatus ?? 200}).`
                                : vState === "verified_absent"
                                  ? `Fetched page body (HTTP ${src.verification.httpStatus ?? 200}) — ${props.brandName} does not appear anywhere on the page.`
                                  : `Could not read page body (${src.verification.errorReason ?? "blocked"}).`}
                            </p>
                          )}
                          {src.verification?.excerpt && (
                            <blockquote className="ws-excerpt">
                              {src.verification.excerpt}
                            </blockquote>
                          )}
                          <p>
                            <strong>Engines reading this page:</strong>{" "}
                            {src.providers.map((p) => PROVIDER_LABELS[p] ?? p).join(" · ")}
                          </p>
                          <p>
                            <strong>How to appear here:</strong> {src.guidance}
                          </p>
                          <p>
                            <a href={src.url} target="_blank" rel="noopener noreferrer">
                              Open cited page ↗
                            </a>
                          </p>
                        </div>
                      </details>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* ==================== TAB 3: QUESTIONS & EVIDENCE ==================== */}
      {tab === "questions" && (
        <section role="tabpanel" aria-label="Questions and evidence">
          <span className="kicker">
            Buyer questions · Rolled up across all providers ({workspace.questions.length})
          </span>
          <h2 className="ws-heading">
            Every question, its engine breakdown, and every captured sample.
          </h2>
          <p className="sub">
            Open any question to switch between AI providers, read all captured samples, and inspect the exact web sources retrieved for each answer.
          </p>

          <div className="ws-filters">
            {(["all", "Discovery", "Comparison", "Alternatives", "Use-case", "Reputation"] as const).map(
              (intent) => (
                <button
                  key={intent}
                  type="button"
                  className="ws-pill"
                  aria-pressed={intentFilter === intent}
                  onClick={() => setIntentFilter(intent)}
                >
                  {intent === "all" ? `All intents (${workspace.questions.length})` : intent}
                </button>
              ),
            )}
            <input
              type="search"
              className="ws-search"
              value={qSearch}
              onChange={(e) => setQSearch(e.target.value)}
              placeholder="Search questions or competitors..."
              aria-label="Search questions or competitors"
            />
          </div>

          {filteredQuestions.length === 0 ? (
            <p className="muted">No questions match this filter.</p>
          ) : (
            <div className="ws-list">
              {filteredQuestions.map((q) => {
                const providers = Object.keys(q.samplesByProvider).sort();
                const activeProv = selectedProvider[q.key] ?? providers[0] ?? "";
                const samples = q.samplesByProvider[activeProv] ?? [];
                const activeSampIdx = Math.min(
                  selectedSample[q.key] ?? 0,
                  Math.max(0, samples.length - 1),
                );
                const activeSample = samples[activeSampIdx];

                return (
                  <details key={q.key} className="ws-q-row">
                    <summary className="ws-q-summary">
                      <div>
                        <span className="ws-tag ws-tag-accent">{q.intent}</span>
                        <span className="ws-q-text">{q.promptText}</span>
                        <span className="ws-q-hint">
                          Inspect samples &amp; retrieved sources
                          {q.searchQueries.length > 0
                            ? ` · ${q.searchQueries.length} live search quer${q.searchQueries.length === 1 ? "y" : "ies"}`
                            : ""}{" "}
                          ↓
                        </span>
                      </div>
                      <div className="ws-engine-strip">
                        {Object.entries(q.perProvider)
                          .sort(([a], [b]) => a.localeCompare(b))
                          .map(([prov, rate]) => (
                            <span
                              key={prov}
                              className={`ws-eng-cell ${rate > 0 ? "hit" : "miss"}`}
                            >
                              {PROVIDER_SHORT[prov] ?? prov} {pct(rate)}
                            </span>
                          ))}
                      </div>
                      <div className="ws-num">
                        <strong style={{ fontSize: 20 }}>{pct(q.brandRate)}</strong>
                        {q.deltaPts !== null && (
                          <div className={`delta ${q.deltaPts > 0 ? "up" : q.deltaPts < 0 ? "down" : "flat"}`}>
                            {q.deltaPts > 0
                              ? `+${q.deltaPts} pts`
                              : q.deltaPts < 0
                                ? `${q.deltaPts} pts`
                                : "flat"}
                          </div>
                        )}
                      </div>
                      <div className="ws-small">
                        <span className="muted">Leader:</span>
                        <br />
                        <strong>{q.leader ? q.leader.name : "None"}</strong>{" "}
                        {q.leader && <span className="muted ws-num">({pct(q.leader.rate)})</span>}
                      </div>
                    </summary>

                    <div className="ws-drawer">
                      {providers.length > 0 && activeSample ? (
                        <>
                          <div className="ws-drawer-controls">
                            <div className="ws-seg-group" aria-label="Select AI engine">
                              {providers.map((prov) => (
                                <button
                                  key={prov}
                                  type="button"
                                  className="ws-seg-btn"
                                  aria-pressed={prov === activeProv}
                                  onClick={() => {
                                    setSelectedProvider((cur) => ({ ...cur, [q.key]: prov }));
                                    setSelectedSample((cur) => ({ ...cur, [q.key]: 0 }));
                                  }}
                                >
                                  {PROVIDER_LABELS[prov] ?? prov}
                                </button>
                              ))}
                            </div>
                            <div className="ws-seg-group" aria-label="Select sample">
                              {samples.map((sm, idx) => (
                                <button
                                  key={`${sm.runId}-${sm.sampleIndex}-${idx}`}
                                  type="button"
                                  className="ws-seg-btn"
                                  aria-pressed={idx === activeSampIdx}
                                  onClick={() =>
                                    setSelectedSample((cur) => ({ ...cur, [q.key]: idx }))
                                  }
                                >
                                  Sample {idx + 1} · {sm.cited ? (sm.linked ? "Linked" : "Cited") : "Missed"}
                                </button>
                              ))}
                            </div>
                          </div>

                          {q.searchQueries.length > 0 && (
                            <div className="ws-fanout-bar">
                              <span className="kicker" style={{ marginRight: 6 }}>
                                What AI searched for
                              </span>
                              <div className="ws-fanout-pills">
                                {q.searchQueries.map((sq) => (
                                  <span key={sq.query} className="ws-fanout-pill">
                                    &ldquo;{sq.query}&rdquo;{" "}
                                    <span className="muted">
                                      ({sq.providers.map((p) => PROVIDER_SHORT[p] ?? p).join(", ")})
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="ws-evidence-grid">
                            <div>
                              <div className="ws-prose">
                                {renderHighlightedProse(
                                  activeSample.responseText,
                                  props.brandName,
                                  q.leader?.name,
                                )}
                              </div>
                            </div>
                            <div>
                              <span className="kicker">
                                Retrieved sources ({activeSample.sources.length})
                              </span>
                              {activeSample.sources.length === 0 ? (
                                <p className="muted ws-small" style={{ marginTop: 8 }}>
                                  No grounded URLs returned for this sample.
                                </p>
                              ) : (
                                <ul className="ws-retrieved-list">
                                  {activeSample.sources.map((src, i) => (
                                    <li key={`${src.url}-${i}`}>
                                      <a
                                        href={src.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{ fontWeight: 600, wordBreak: "break-word" }}
                                      >
                                        {src.domain}
                                      </a>
                                      {src.title && src.title !== src.domain && (
                                        <div className="muted ws-small">{src.title}</div>
                                      )}
                                      <span
                                        className={`ws-tag ${
                                          src.ownPresent
                                            ? "ws-tag-win"
                                            : src.category === "competitor"
                                              ? "ws-tag-warn"
                                              : "ws-tag-loss"
                                        }`}
                                        style={{ marginTop: 4 }}
                                      >
                                        {src.ownPresent
                                          ? "Your brand detected"
                                          : src.category === "competitor"
                                            ? "Competitor site"
                                            : "Missing your brand"}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        </>
                      ) : (
                        <p className="muted">No response text available for this question.</p>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 4: ACTION PLAN ==================== */}
      {tab === "actions" && (
        <section role="tabpanel" aria-label="Action plan">
          <span className="kicker">How to appear · Ranked by leverage</span>
          <h2 className="ws-heading">Evidence-backed moves to close your widest gaps.</h2>
          <p className="sub">
            Built directly from the third-party sources AI engines retrieved, your crawl health, and the buyer questions where competitors out-cite {props.brandName}. Mark an action shipped to log it automatically onto your trend timeline.
          </p>

          <div className="ws-filters">
            {(["all", "Technical", "Off-Site", "On-Site", "Positioning"] as const).map((bucket) => (
              <button
                key={bucket}
                type="button"
                className="ws-pill"
                aria-pressed={actionFilter === bucket}
                onClick={() => setActionFilter(bucket)}
              >
                {bucket === "all" ? `All actions (${workspace.actions.length})` : bucket}
              </button>
            ))}
          </div>

          {filteredActions.length === 0 ? (
            <p className="muted">
              No open actions in this category. You currently match or lead tracked competitors on measured prompts.
            </p>
          ) : (
            <div className="ws-actions">
              {filteredActions.map((action) => {
                const state = actionStates[action.key]?.status ?? "open";
                const shipped = state === "shipped";
                const bucketCls =
                  action.bucket === "Technical"
                    ? "ws-tag-loss"
                    : action.bucket === "Off-Site"
                      ? "ws-tag-warn"
                      : action.bucket === "On-Site"
                        ? "ws-tag-accent"
                        : "ws-tag-muted";

                return (
                  <article
                    key={action.key}
                    className={`ws-action-item${shipped ? " shipped" : ""}`}
                  >
                    <div className="ws-action-meta">
                      <span className="kicker">Priority {action.priority}</span>
                      <span>
                        <span className={`ws-tag ${bucketCls}`}>{action.bucket}</span>
                      </span>
                      <span className="muted ws-small">{action.impact}</span>
                    </div>
                    <div className="ws-action-body">
                      <h3 className="ws-action-title">
                        {action.title}{" "}
                        {shipped && <span className="ws-tag ws-tag-win">Shipped ✓</span>}
                      </h3>
                      <p>{action.summary}</p>
                      <div className="ws-action-evidence">
                        <strong>Evidence:</strong> {action.evidence}
                        {action.outreach && (
                          <>
                            <br />
                            <br />
                            <strong>Playbook:</strong> {action.outreach}
                          </>
                        )}
                        {action.urls.length > 0 && (
                          <div style={{ marginTop: 10 }}>
                            {action.urls.map((u) => (
                              <a
                                key={u}
                                href={u}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ marginRight: 16 }}
                              >
                                Inspect source ↗
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="ws-action-controls">
                        <button
                          type="button"
                          className={shipped ? "ws-btn-secondary" : "btn-primary"}
                          disabled={actionBusyKey === action.key}
                          onClick={() => handleToggleAction(action)}
                        >
                          {actionBusyKey === action.key
                            ? "Saving…"
                            : shipped
                              ? "Mark open again"
                              : "Mark shipped & log on chart"}
                        </button>
                        {action.agentPrompt && (
                          <button
                            type="button"
                            className="ws-btn-secondary"
                            onClick={() => {
                              setOpenPromptKey((cur) =>
                                cur === action.key ? null : action.key,
                              );
                              void copyText(action.agentPrompt!, action.key);
                            }}
                          >
                            {copiedKey === action.key
                              ? "Copied agent prompt ✓"
                              : openPromptKey === action.key
                                ? "Hide coding-agent prompt"
                                : "Copy coding-agent prompt"}
                          </button>
                        )}
                      </div>
                      {action.agentPrompt && openPromptKey === action.key && (
                        <pre className="ws-prompt-block">{action.agentPrompt}</pre>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 5: SITE HEALTH ==================== */}
      {tab === "health" && (
        <section role="tabpanel" aria-label="Site health">
          <span className="kicker">
            Crawlability &amp; AI bot access
            {props.brandWebsite ? ` · ${props.brandWebsite.replace(/^https?:\/\//, "")}` : ""}
          </span>
          <h2 className="ws-heading">
            {!props.brandWebsite
              ? "Add your website in Brand settings to monitor crawl health."
              : !workspace.crawlHealth
                ? "Run your first crawl check to verify AI bots can reach your pages."
                : workspace.crawlHealth.state === "queued" || workspace.crawlHealth.state === "running"
                  ? "Crawl check in progress."
                  : crawlIssuesCount > 0
                    ? `${crawlIssuesCount} crawl-path issue${crawlIssuesCount === 1 ? "" : "s"} found on ${workspace.crawlHealth.domain}.`
                    : `Your crawl paths on ${workspace.crawlHealth.domain} are healthy.`}
          </h2>
          <p className="sub">
            AI search engines cannot cite pages blocked by robots.txt or orphaned from internal links. Run a fresh check anytime to verify search crawlers and AI search bots can reach your site.
          </p>

          {props.brandWebsite && (
            <div style={{ marginBottom: 24 }}>
              <button
                type="button"
                className="btn-primary"
                disabled={crawlTriggerBusy}
                onClick={handleTriggerCrawl}
              >
                {crawlTriggerBusy ? "Starting crawl…" : "Run fresh crawl check"}
              </button>
              {crawlTriggerMsg && (
                <p className="note" role="status">
                  {crawlTriggerMsg}
                </p>
              )}
            </div>
          )}

          {workspace.crawlHealth && (
            <>
              <p className="muted ws-small" style={{ marginBottom: 24 }}>
                Last check: <strong>{shortDate(workspace.crawlHealth.createdAt)}</strong> · State:{" "}
                <strong>{workspace.crawlHealth.state}</strong> · Pages crawled:{" "}
                <strong>
                  {workspace.crawlHealth.pagesCrawled} / {workspace.crawlHealth.pagesDiscovered}
                </strong>
              </p>

              {workspace.crawlHealth.phase1 && (
                <>
                  <span className="kicker">robots.txt · Bot access by category</span>
                  <table className="runs" style={{ marginTop: 12, marginBottom: 32 }}>
                    <thead>
                      <tr>
                        <th>Bot</th>
                        <th>Category</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workspace.crawlHealth.phase1.bot_access.map((b) => (
                        <tr key={b.bot}>
                          <td>
                            <strong>{b.bot}</strong>
                          </td>
                          <td>
                            {b.category === "ai_search"
                              ? "AI search (live answers)"
                              : b.category === "search_engine"
                                ? "Search engine"
                                : "AI training (policy choice)"}
                          </td>
                          <td>
                            <span
                              className={`ws-tag ${
                                b.allowed
                                  ? "ws-tag-win"
                                  : b.category === "ai_training"
                                    ? "ws-tag-muted"
                                    : "ws-tag-loss"
                              }`}
                            >
                              {b.allowed
                                ? "Allowed"
                                : b.category === "ai_training"
                                  ? "Blocked (policy)"
                                  : "Blocked"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              <span className="kicker">Crawl-path findings ({crawlIssuesCount})</span>
              {crawlIssuesCount === 0 ? (
                <p className="muted" style={{ marginTop: 10 }}>
                  Every sitemap page is reachable by internal links and no search or AI-search crawler is locked out.
                </p>
              ) : (
                <ul className="ws-findings-list">
                  {workspace.crawlHealth.findings
                    .filter((f) => f.tier === "headline")
                    .map((f, idx) => (
                      <li key={idx}>
                        <span
                          className={`ws-tag ${
                            f.severity === "critical" ? "ws-tag-loss" : "ws-tag-warn"
                          }`}
                        >
                          {f.severity}
                        </span>{" "}
                        {describeFinding(f)}
                      </li>
                    ))}
                </ul>
              )}

              {workspace.crawlHealth.fixPrompt && (
                <div style={{ marginTop: 32 }}>
                  <span className="kicker">Fix with your coding agent</span>
                  <p className="muted ws-small" style={{ margin: "8px 0 12px" }}>
                    Paste into Claude Code, Cursor, or Hermes in your site&rsquo;s repo to repair these findings and open a PR.
                  </p>
                  <button
                    type="button"
                    className="ws-btn-secondary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(workspace.crawlHealth!.fixPrompt!);
                      } catch {
                        // ignore
                      }
                      setCrawlPromptCopied(true);
                      setTimeout(() => setCrawlPromptCopied(false), 2000);
                    }}
                  >
                    {crawlPromptCopied ? "Copied fix prompt ✓" : "Copy fix prompt"}
                  </button>
                  <pre className="ws-prompt-block">{workspace.crawlHealth.fixPrompt}</pre>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
