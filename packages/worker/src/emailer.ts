// Email sending via Postmark, with a local_stub mode that writes the email
// HTML to ./outbox/<id>.html so you can preview it in a browser without a
// Postmark account.
//
// The worker sends report-ready and refund emails. The web webhook owns the
// immediate order-received confirmation so payment provisioning has one
// authoritative implementation.

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as postmark from "postmark";
import { env, isPostmarkStub } from "./env";

export type EmailResult =
  | { ok: true; message_id: string; mode: "local_stub" | "live" }
  | { ok: false; code: string; message: string };

const OUTBOX_DIR = resolve(import.meta.dir, "..", "outbox");

let _client: postmark.ServerClient | null = null;
function client(): postmark.ServerClient {
  if (_client) return _client;
  if (!env.postmarkToken) {
    throw new Error("POSTMARK_SERVER_TOKEN required when POSTMARK_MODE=live");
  }
  _client = new postmark.ServerClient(env.postmarkToken);
  return _client;
}

async function sendOrStub(args: {
  to: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
  tag: "report" | "refund" | "monitor" | "snapshot";
  jobId: string;
}): Promise<EmailResult> {
  if (isPostmarkStub()) {
    try {
      mkdirSync(OUTBOX_DIR, { recursive: true });
      const filename = `${Date.now()}-${args.tag}-${args.jobId}.html`;
      const path = resolve(OUTBOX_DIR, filename);
      const header = `<!--
  STUB EMAIL (not actually sent)
  to:      ${args.to}
  from:    ${env.postmarkFrom}
  subject: ${args.subject}
  tag:     ${args.tag}
  job:     ${args.jobId}
-->`;
      writeFileSync(path, header + "\n" + args.htmlBody, "utf8");
      console.log(`[postmark stub] wrote ${path}`);
      return { ok: true, message_id: `stub_${args.jobId}_${args.tag}`, mode: "local_stub" };
    } catch (e) {
      return {
        ok: false,
        code: "STUB_WRITE_FAILED",
        message: (e as Error).message,
      };
    }
  }

  try {
    const response = await client().sendEmail({
      From: `${env.postmarkFromName} <${env.postmarkFrom}>`,
      To: args.to,
      ReplyTo: env.postmarkReplyTo || undefined,
      Subject: args.subject,
      HtmlBody: args.htmlBody,
      TextBody: args.textBody ?? "",
      Tag: args.tag,
      MessageStream: "outbound",
      Metadata: { job_id: args.jobId },
    });
    return {
      ok: true,
      message_id: response.MessageID,
      mode: "live",
    };
  } catch (e) {
    const err = e as { code?: number; message?: string };
    return {
      ok: false,
      code: err.code !== undefined ? `POSTMARK_${err.code}` : "POSTMARK_UNKNOWN",
      message: err.message ?? String(e),
    };
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// --- report template ---------------------------------------------------------

export type ReportEmailDigest = {
  citation_rate: number;
  linked_rate: number;
  samples_total: number;
  delta_pts: number | null;
  third_party_share: number | null;
  top_action_title: string | null;
  top_action_summary: string | null;
  top_missing_source: string | null;
  rival_notes?: string[];
  dashboard_url?: string;
};

function fmtPct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

export function renderReportReadyHtml(args: {
  brand_name: string;
  report_url: string;
  digest?: ReportEmailDigest;
  /** Overrides for the free-snapshot variant. Plain text; escaped here. */
  copy?: { kicker: string; heading: string; body: string; button: string };
}): string {
  const brand = escapeHtml(args.brand_name);
  const url = escapeHtml(args.report_url);
  const d = args.copy ? undefined : args.digest;
  const deltaText =
    d && d.delta_pts !== null
      ? d.delta_pts > 0
        ? ` (+${d.delta_pts} pts vs previous run)`
        : d.delta_pts < 0
          ? ` (${d.delta_pts} pts vs previous run)`
          : " (unchanged vs previous run)"
      : "";
  const copy = args.copy
    ? {
        kicker: escapeHtml(args.copy.kicker),
        heading: escapeHtml(args.copy.heading),
        body: escapeHtml(args.copy.body),
        button: escapeHtml(args.copy.button),
      }
    : d
      ? {
          kicker: "Visibility briefing",
          heading: `${brand} is cited in ${fmtPct(d.citation_rate)} of answers${escapeHtml(deltaText)}.`,
          body: "Open the full report in your browser for source intelligence, highlighted model responses, and provider breakdown.",
          button: "View report",
        }
      : {
          kicker: "Report ready",
          heading: `Your ${brand} visibility report is ready.`,
          body: "Open the report in your browser for the clean table layout, highlighted model responses, and provider breakdown.",
          button: "View report",
        };
  const metricsBlock = d
    ? `<div class="stats"><div><span class="label">Answer citation rate</span><strong>${fmtPct(d.citation_rate)}</strong></div><div><span class="label">Linked web citations</span><strong>${fmtPct(d.linked_rate)}</strong></div><div><span class="label">Answers analyzed</span><strong>${d.samples_total}</strong></div></div>`
    : "";
  const sourceNote =
    d && d.top_missing_source
      ? `<p><strong>Top third-party source to target:</strong> ${escapeHtml(d.top_missing_source)}${d.third_party_share !== null ? ` (${fmtPct(d.third_party_share)} of all retrieved sources were third-party sites)` : ""}.</p>`
      : "";
  const actionBlock =
    d && d.top_action_title
      ? `<div class="callout"><span class="kicker">Highest-leverage next move</span><p style="margin:8px 0 6px"><strong>${escapeHtml(d.top_action_title)}</strong></p>${d.top_action_summary ? `<p class="muted" style="margin:0;font-size:15px">${escapeHtml(d.top_action_summary)}</p>` : ""}</div>`
      : "";
  const rivalNotesBlock =
    d && d.rival_notes && d.rival_notes.length > 0
      ? `<div class="rival-box"><span class="kicker" style="color:#9f3a21">Rival notes since last run</span><ul style="margin:8px 0 0;padding-left:18px;font-size:15px;color:#241f19">${d.rival_notes.slice(0, 3).map((note) => `<li style="margin:4px 0">${escapeHtml(note)}</li>`).join("")}</ul></div>`
      : "";
  const dashLink =
    d?.dashboard_url
      ? `<p><a href="${escapeHtml(d.dashboard_url)}" style="color:#376b5b;font-weight:600">Open interactive brand workspace &rarr;</a></p>`
      : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your openllmrank report is ready</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=DM+Sans:wght@400;500;600&display=swap">
<style>
body{margin:0;background:#fbf8f0;color:#241f19;font-family:"DM Sans",-apple-system,BlinkMacSystemFont,sans-serif;line-height:1.55}
.wrap{max-width:600px;margin:0 auto;padding:48px 28px}
.kicker{font-size:12px;font-weight:700;letter-spacing:.11em;text-transform:uppercase;color:#376b5b}
h1{font-family:"Fraunces",Georgia,serif;font-size:34px;font-weight:500;line-height:1.06;margin:12px 0 20px;letter-spacing:-0.015em}
p{font-size:16px;color:#241f19;margin:0 0 16px}
.muted{color:#756c60}
.stats{display:flex;gap:24px;flex-wrap:wrap;padding:16px 0;margin:20px 0;border-top:1px solid #e3d8c6;border-bottom:1px solid #e3d8c6}
.stats .label{display:block;font-size:12px;color:#756c60}
.stats strong{font-family:"Fraunces",Georgia,serif;font-size:28px;font-weight:500;font-variant-numeric:tabular-nums}
.callout{background:#f2eadc;border:1px solid #e3d8c6;border-radius:7px;padding:16px 18px;margin:18px 0 22px}
.rival-box{background:#fbf4ec;border:1px solid #e6d1be;border-left:3px solid #b86b2b;border-radius:7px;padding:14px 18px;margin:16px 0 20px}
.button{display:inline-block;background:#376b5b;color:#fbf8f0;text-decoration:none;border-radius:7px;padding:14px 22px;font-weight:700;margin:10px 0 14px}
.url{word-break:break-all;font-size:13px;color:#756c60}
hr{border:0;border-top:1px solid #e3d8c6;margin:32px 0}
.sig{font-family:"Fraunces",Georgia,serif;font-style:italic;color:#756c60}
</style></head>
<body><div class="wrap">
<span class="kicker">${copy.kicker}</span>
<h1>${copy.heading}</h1>
${metricsBlock}
${sourceNote}
${rivalNotesBlock}
${actionBlock}
<p>${copy.body}</p>
<p><a class="button" href="${url}">${copy.button}</a></p>
${dashLink}
<p class="url">${url}</p>
<hr>
<p class="sig">— openllmrank</p>
</div></body></html>`;
}

export function renderReportReadyText(args: {
  brand_name: string;
  report_url: string;
  digest?: ReportEmailDigest;
}): string {
  const d = args.digest;
  const lines = [
    d
      ? `${args.brand_name} AI visibility briefing: ${fmtPct(d.citation_rate)} answer citation rate (${fmtPct(d.linked_rate)} linked citations across ${d.samples_total} answers).`
      : `Your openllmrank visibility report for ${args.brand_name} is ready.`,
  ];
  if (d?.top_missing_source) {
    lines.push("", `Top third-party source to target: ${d.top_missing_source}`);
  }
  if (d?.rival_notes && d.rival_notes.length > 0) {
    lines.push("", "Rival notes since last run:");
    for (const note of d.rival_notes.slice(0, 3)) {
      lines.push(`- ${note}`);
    }
  }
  if (d?.top_action_title) {
    lines.push("", `Highest-leverage next move: ${d.top_action_title}`);
    if (d.top_action_summary) lines.push(d.top_action_summary);
  }
  lines.push("", "View report:", args.report_url);
  if (d?.dashboard_url) {
    lines.push("", "Interactive brand workspace:", d.dashboard_url);
  }
  lines.push("", "— openllmrank");
  return lines.join("\n");
}

export async function sendReport(args: {
  jobId: string;
  to: string;
  brand_name: string;
  reportUrl: string;
  digest?: ReportEmailDigest;
}): Promise<EmailResult> {
  const subject = args.digest
    ? `${args.brand_name} AI visibility: ${fmtPct(args.digest.citation_rate)}${args.digest.delta_pts !== null && args.digest.delta_pts !== 0 ? ` (${args.digest.delta_pts > 0 ? "+" : ""}${args.digest.delta_pts} pts)` : ""}`
    : `Your openllmrank visibility report for ${args.brand_name}`;
  return await sendOrStub({
    to: args.to,
    subject,
    htmlBody: renderReportReadyHtml({
      brand_name: args.brand_name,
      report_url: args.reportUrl,
      digest: args.digest,
    }),
    textBody: renderReportReadyText({
      brand_name: args.brand_name,
      report_url: args.reportUrl,
      digest: args.digest,
    }),
    tag: "report",
    jobId: args.jobId,
  });
}

export async function sendSnapshotReady(args: {
  jobId: string;
  to: string;
  brand_name: string;
  snapshotUrl: string;
}): Promise<EmailResult> {
  return await sendOrStub({
    to: args.to,
    subject: `Does AI recommend ${args.brand_name}? Your free snapshot is ready`,
    htmlBody: renderReportReadyHtml({
      brand_name: args.brand_name,
      report_url: args.snapshotUrl,
      copy: {
        kicker: "Free snapshot ready",
        heading: `See how often AI recommends ${args.brand_name}.`,
        body: "We asked ChatGPT, Claude, Gemini, Perplexity and Grok the questions your buyers ask, and counted who they named: you or your competitors.",
        button: "See my snapshot",
      },
    }),
    textBody: `Your free AI visibility snapshot for ${args.brand_name} is ready.

See who ChatGPT, Claude, Gemini, Perplexity and Grok recommend:
${args.snapshotUrl}

— openllmrank`,
    tag: "snapshot",
    jobId: args.jobId,
  });
}

/** Generic send for callers that render their own body (monitor emails).
 * Kept thin so all Postmark/stub plumbing stays in sendOrStub. */
export async function sendRawEmail(args: {
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  tag: "monitor";
  refId: string;
}): Promise<EmailResult> {
  return await sendOrStub({
    to: args.to,
    subject: args.subject,
    htmlBody: args.htmlBody,
    textBody: args.textBody,
    tag: args.tag,
    jobId: args.refId,
  });
}

// --- refund-notification template -------------------------------------------

export function renderRefundHtml(args: {
  brand_name: string;
  amount_cents: number;
  currency: string;
  error_message: string;
}): string {
  const amount = (args.amount_cents / 100).toFixed(2);
  const brandName = escapeHtml(args.brand_name);
  const currency = escapeHtml(args.currency.toUpperCase());
  const errorMessage = escapeHtml(args.error_message);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>openllmrank: your order has been refunded</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500&family=DM+Sans:wght@400;500&display=swap">
<style>
body{margin:0;background:#fbf8f0;color:#241f19;font-family:"DM Sans",-apple-system,BlinkMacSystemFont,sans-serif;line-height:1.55}
.wrap{max-width:560px;margin:0 auto;padding:48px 28px}
.kicker{font-size:12px;font-weight:700;letter-spacing:.11em;text-transform:uppercase;color:#9f3a21}
h1{font-family:"Fraunces",Georgia,serif;font-size:32px;font-weight:500;line-height:1.05;margin:12px 0 24px;letter-spacing:-0.01em}
p{font-size:16px;margin:0 0 16px}
.muted{color:#756c60;font-size:14px}
hr{border:0;border-top:1px solid #e3d8c6;margin:32px 0}
.sig{font-family:"Fraunces",Georgia,serif;font-style:italic;color:#756c60}
</style></head>
<body><div class="wrap">
<span class="kicker">Refund processed</span>
<h1>We couldn't generate your report.</h1>
<p>Something went wrong while running your openllmrank order for <strong>${brandName}</strong>. We've refunded the full $${amount} ${currency} to your card. It should appear within 5-10 business days.</p>
<p>If you'd like to try again, reply to this email and we'll look into what happened.</p>
<p class="muted">Technical detail: ${errorMessage}</p>
<hr>
<p class="sig">— openllmrank</p>
</div></body></html>`;
}

export async function sendRefundNotice(args: {
  jobId: string;
  to: string;
  brand_name: string;
  amount_cents: number;
  currency: string;
  error_message: string;
}): Promise<EmailResult> {
  return await sendOrStub({
    to: args.to,
    subject: `openllmrank: your order for ${args.brand_name} has been refunded`,
    htmlBody: renderRefundHtml({
      brand_name: args.brand_name,
      amount_cents: args.amount_cents,
      currency: args.currency,
      error_message: args.error_message,
    }),
    tag: "refund",
    jobId: args.jobId,
  });
}
