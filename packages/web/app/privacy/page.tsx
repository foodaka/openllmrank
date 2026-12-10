import { BrandLogo } from "@/app/_components/brand-logo";
import Link from "next/link";
import { ContactLink } from "../_components/contact-link";

export const metadata = {
  title: "Privacy Policy",
  alternates: { canonical: "/privacy" },
  description:
    "How openllmrank collects, uses, and protects your information.",
};

export default function PrivacyPage() {
  return (
    <>
      <nav className="site-nav">
        <Link href="/" className="wordmark"><BrandLogo /></Link>
        <ul className="site-nav-links">
          <li><Link href="/">Home</Link></li>
          <li><Link href="/terms">Terms</Link></li>
        </ul>
      </nav>

      <main>
        <article className="wrap legal">
          <span className="kicker">Privacy Policy</span>
          <h1>Privacy Policy</h1>
          <p className="muted updated">Last updated: December 10, 2026</p>

          <p>
            openllmrank (&ldquo;we,&rdquo; &ldquo;us&rdquo;) operates the
            website at openllmrank.io and the related AI-search visibility
            report service. This policy explains what we collect, why, who
            we share it with, and what rights you have. We do not sell your
            personal data to anyone, ever.
          </p>

          <h2>1. What we collect</h2>
          <p>When you purchase a report, we collect:</p>
          <ul>
            <li>
              <strong>Email address</strong> &mdash; so we can deliver
              your report and any service-related messages.
            </li>
            <li>
              <strong>Brand information</strong> &mdash; the brand name,
              website, category, competitor names, and buying questions you
              provide through the signup wizard. This is the input we send
              to grounded OpenAI, Anthropic, Google Gemini, Perplexity,
              and xAI Grok APIs on your behalf.
            </li>
            <li>
              <strong>Payment information</strong> &mdash; collected
              directly by Stripe. We never see or store your card number.
              We do store a Stripe customer ID and the payment status
              (paid, refunded) so we can issue your report and handle
              refunds.
            </li>
            <li>
              <strong>Basic site analytics</strong> &mdash; aggregate
              page views, traffic-source categories, and product funnel events via Vercel Analytics. We keep the first public landing page and a broad referral category in session storage for up to 30 minutes and attach those fields to checkout metadata to understand which pages lead to purchases. These analytics events exclude email addresses, submitted domains, prompts, and payment identifiers. Attribution attached to purchases is retained with the order records.
            </li>
            <li>
              <strong>Google Search Console data (optional)</strong> &mdash;
              only if you choose to connect Google Search Console. See
              section 3 for exactly what we read and how we handle it.
            </li>
          </ul>

          <h2>2. How we use it</h2>
          <p>We use the data above to:</p>
          <ul>
            <li>Generate and email the report you paid for.</li>
            <li>Process your payment and refunds.</li>
            <li>Improve the report format and the underlying CLI.</li>
            <li>
              Reply when you email us with a support question.
            </li>
          </ul>

          <h2 id="google">3. Google user data (Google Search Console)</h2>
          <p>
            Connecting Google Search Console is optional. If you connect
            it, you sign in with Google and grant openllmrank read-only
            access to your Search Console data. This section explains what
            we access and how we use, store, share, and delete it.
          </p>
          <p><strong>What we access.</strong></p>
          <ul>
            <li>
              Your Google account email address, so we can show which
              account is connected (Google scopes <code>openid</code> and{" "}
              <code>email</code>).
            </li>
            <li>
              Read-only Search Console data for the property you choose
              (scope <code>webmasters.readonly</code>): the list of
              properties you can access, and search performance data
              (clicks, impressions, click-through rate, average position)
              by date, search query, page, and search type, including
              Google&rsquo;s separate data for AI Overviews and AI Mode
              where available.
            </li>
          </ul>
          <p>
            We never write to, change, or delete anything in your Google
            account or Search Console. We do not access Gmail, Drive,
            Analytics, or any other Google service.
          </p>
          <p><strong>How we use it.</strong> Only to provide the features
            you see in your openllmrank dashboard for that brand:
          </p>
          <ul>
            <li>
              Showing your Google search performance next to your AI
              citation results.
            </li>
            <li>
              Computing recommendations (for example, searches close to
              page one, or pages Google ranks well but AI answers don&rsquo;t
              cite) and adding them to your action list.
            </li>
            <li>
              Answering questions you ask in the in-app chat about your own
              data. To answer, we send the relevant Search Console figures
              (aggregate numbers, search queries, and page URLs) together
              with your question to OpenAI&rsquo;s API. OpenAI processes
              this only to return the answer; it is not used to train
              models.
            </li>
          </ul>
          <p>
            We do not use Google user data for advertising, we do not sell
            it, we do not use it to train or improve AI or machine-learning
            models, and we do not use it to build profiles of people. No
            one at openllmrank reads your Search Console data except to
            provide support you request, for security, or where required by
            law.
          </p>
          <p><strong>Who can see it.</strong> Only signed-in users of your
            openllmrank account (you, and anyone you invite to share your
            account). It is never shown on public pages or in shared
            report links.
          </p>
          <p><strong>How we store and protect it.</strong> The Google access
            token that lets us sync your data is encrypted (AES-256-GCM)
            before it is stored and is never sent to your browser. Synced
            Search Console data is stored in our database (Supabase) and
            refreshed about once a day; we keep only the most recent
            syncs. All traffic is encrypted in transit (HTTPS/TLS).
          </p>
          <p><strong>Deletion.</strong> You can disconnect Google Search
            Console at any time from the Google Search page in your
            dashboard. Disconnecting immediately deletes the stored token
            and all Search Console data we imported for that brand, and
            asks Google to revoke our access. You can also revoke access
            yourself at{" "}
            <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>
            ; we then stop syncing, and you can delete the remaining data by
            disconnecting or via our{" "}
            <ContactLink defaultSubject="Delete my Google data">contact form</ContactLink>
            . Deleting your openllmrank account or brand also deletes it.
          </p>
          <p>
            <strong>Limited Use.</strong> openllmrank&rsquo;s use and
            transfer to any other app of information received from Google
            APIs will adhere to the{" "}
            <a href="https://developers.google.com/terms/api-services-user-data-policy">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>

          <h2>4. Who we share it with</h2>
          <p>
            We use a small number of vetted third-party providers to run
            the service. They process your data only on our behalf and
            under their own privacy commitments:
          </p>
          <ul>
            <li>
              <strong>Stripe</strong> &mdash; payment processing.
            </li>
            <li>
              <strong>Google</strong> &mdash; if you connect Search
              Console, we receive your data from Google&rsquo;s APIs as
              described in section 3. We do not send your other data to
              Google for this.
            </li>
            <li>
              <strong>Postmark</strong> &mdash; transactional email
              delivery (your report and receipts).
            </li>
            <li>
              <strong>OpenAI, Anthropic, Google, Perplexity, and xAI</strong>{" "}
              &mdash; we send your prompts (the buying questions you
              provide) to their APIs to generate the analysis. If you use
              the in-app chat, we also send your question and the report or
              Search Console figures needed to answer it to OpenAI (see
              section 3). We do not send your email or payment information
              to them.
            </li>
            <li>
              <strong>Supabase</strong> &mdash; managed Postgres for
              storing your job record, report, and (if connected) your
              encrypted Google token and synced Search Console data.
            </li>
            <li>
              <strong>Railway</strong> and <strong>Vercel</strong>{" "}
              &mdash; hosting infrastructure for the worker and website.
            </li>
          </ul>
          <p>
            We do not sell, rent, or trade your personal information to
            any third party for marketing purposes.
          </p>

          <h2>5. How long we keep it</h2>
          <p>
            We keep your job record and generated report indefinitely so
            you can request a re-send. Google Search Console data is kept
            only while Search Console is connected (see section 3). Payment records are retained for
            seven years to satisfy tax and accounting requirements. You
            can request deletion at any time via our{" "}
            <ContactLink defaultSubject="Data deletion request">contact form</ContactLink>
            ; we will delete your job record, report, and email address
            within thirty days, except where retention is legally
            required.
          </p>

          <h2>6. Your rights</h2>
          <p>
            Depending on where you live (GDPR in the EU/UK, CCPA in
            California, and similar laws elsewhere), you may have the
            right to:
          </p>
          <ul>
            <li>Access the personal data we hold about you.</li>
            <li>Correct inaccurate data.</li>
            <li>Delete your data.</li>
            <li>Export your data in a portable format.</li>
            <li>Object to certain processing.</li>
          </ul>
          <p>
            To exercise any of these rights, use our{" "}
            <ContactLink defaultSubject="Privacy rights request">contact form</ContactLink>
            . We respond within thirty days.
          </p>

          <h2>7. Cookies and tracking</h2>
          <p>
            We do not use advertising cookies. Vercel Analytics, which
            powers our basic traffic numbers, is cookieless by design and
            does not identify individuals. Stripe sets cookies necessary
            for fraud prevention on the checkout page; see Stripe&rsquo;s
            privacy policy for details.
          </p>

          <h2>8. Security</h2>
          <p>
            All traffic to openllmrank.io is served over HTTPS. Payment
            information is handled by Stripe and never touches our
            servers. Database access is restricted to our worker
            processes via short-lived credentials.
          </p>

          <h2>9. Children</h2>
          <p>
            openllmrank is a B2B service intended for marketing and
            communications professionals. It is not directed at children
            under thirteen, and we do not knowingly collect data from
            children.
          </p>

          <h2>10. International transfers</h2>
          <p>
            Our service is operated from the United States. If you are
            in the EU, UK, or another region with data-localization
            laws, your data will be transferred to and processed in the
            United States by us and our processors listed above.
          </p>

          <h2>11. Changes to this policy</h2>
          <p>
            We will update the &ldquo;last updated&rdquo; date at the
            top of this page whenever this policy changes. For material
            changes (for example, a new category of data collection), we
            will email customers who have placed an order in the last
            twelve months.
          </p>

          <h2>12. Contact</h2>
          <p>
            Questions about this policy? Reach us via the{" "}
            <ContactLink defaultSubject="Privacy policy question">contact form</ContactLink>
            .
          </p>
        </article>

        <footer className="wrap site-footer">
          <span className="muted">
            openllmrank &middot; Privacy-friendly, open-source analytics for AI search visibility &middot;{" "}
            <Link href="/privacy">Privacy</Link> &middot;{" "}
            <Link href="/terms">Terms</Link> &middot;{" "}
            <ContactLink>Contact</ContactLink> &middot;{" "}
            <a href="https://github.com/foodaka/openllmrank">Open source CLI</a>
          </span>
        </footer>
      </main>

      <style>{`
        .site-nav {
          max-width: 1120px;
          margin: 0 auto;
          padding: 24px 28px 0;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .wordmark {
          font-family: var(--font-display);
          font-size: 22px;
          font-weight: 500;
          color: var(--accent);
          border-bottom: none;
        }
        .site-nav-links {
          list-style: none;
          margin: 0;
          padding: 0;
          display: flex;
          gap: 24px;
        }
        .site-nav-links a {
          font-size: 14px;
          color: var(--ink);
        }
        .site-nav-links a:hover {
          color: var(--accent);
          border-bottom-color: var(--accent);
        }

        .legal {
          max-width: 760px;
          padding-top: 48px;
          padding-bottom: 96px;
        }
        .legal h1 {
          font-size: 52px;
          line-height: 1.02;
          margin: 12px 0 8px;
        }
        .legal .updated {
          font-size: 14px;
          margin-bottom: 32px;
        }
        .legal h2 {
          font-size: 24px;
          margin-top: 40px;
          margin-bottom: 12px;
        }
        .legal p, .legal li {
          font-size: 17px;
          line-height: 1.6;
          color: var(--ink);
        }
        .legal ul {
          margin: 0 0 var(--space-md) 0;
          padding-left: 24px;
        }
        .legal li { margin-bottom: 8px; }
        .legal code { font-size: 0.9em; background: var(--soft); padding: 1px 5px; border-radius: var(--radius-sm); }

        .site-footer {
          padding-top: 24px;
          padding-bottom: 48px;
          border-top: 1px solid var(--line);
          color: var(--muted);
          font-size: 14px;
        }

        @media (max-width: 820px) {
          .legal h1 { font-size: 36px; }
          .legal h2 { font-size: 20px; }
          .site-nav-links { display: none; }
        }
      `}</style>
    </>
  );
}
