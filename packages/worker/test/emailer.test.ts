import { describe, expect, test } from "bun:test";
import {
  renderRefundHtml,
  renderReportReadyHtml,
  renderReportReadyText,
} from "../src/emailer";

describe("report-ready email", () => {
  test("delivers a report link instead of embedding the full report table", () => {
    const html = renderReportReadyHtml({
      brand_name: "Acme",
      report_url: "https://app.openllmrank.com/reports/00000000-0000-4000-8000-000000000000",
    });
    expect(html).toContain("View report");
    expect(html).toContain("/reports/00000000-0000-4000-8000-000000000000");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Total run cost");
  });

  test("includes the hosted report URL in the plain-text part", () => {
    const text = renderReportReadyText({
      brand_name: "Acme",
      report_url: "https://app.openllmrank.com/reports/report-id",
    });
    expect(text).toContain("https://app.openllmrank.com/reports/report-id");
  });

  test("renders rich editorial digest stats, missing source, and top action without tables", () => {
    const html = renderReportReadyHtml({
      brand_name: "Plausible",
      report_url: "https://openllmrank.io/reports/report-id",
      digest: {
        citation_rate: 0.38,
        linked_rate: 0.19,
        samples_total: 150,
        delta_pts: 6,
        third_party_share: 0.74,
        top_action_title: "Add Plausible to G2 Product Analytics",
        top_action_summary: "G2 appeared in 24/150 answers.",
        top_missing_source: "g2.com/categories/product-analytics (24/150 answers)",
        rival_notes: [
          "PostHog gained a newly cited comparison page (posthog.com/vs/plausible), picked up by perplexity in 4 answers.",
        ],
        dashboard_url: "https://openllmrank.io/dashboard/brand-1",
      },
    });
    expect(html).toContain("38%");
    expect(html).toContain("+6 pts vs previous run");
    expect(html).toContain("19%");
    expect(html).toContain("g2.com/categories/product-analytics");
    expect(html).toContain("Rival notes since last run");
    expect(html).toContain("posthog.com/vs/plausible");
    expect(html).toContain("Add Plausible to G2 Product Analytics");
    expect(html).toContain("/dashboard/brand-1");
    expect(html).not.toContain("<table");
  });
});

describe("refund email", () => {
  test("escapes customer-controlled fields in the HTML body", () => {
    const html = renderRefundHtml({
      brand_name: '<img src=x onerror="alert(1)">',
      amount_cents: 2999,
      currency: "usd",
      error_message: '<script>alert("xss")</script>',
    });

    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>alert");
  });
});
