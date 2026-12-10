import { BrandLogo } from "@/app/_components/brand-logo";
import Link from "next/link";
import { ContactLink } from "./_components/contact-link";
import { getAllPosts } from "../lib/blog";
import { googleSearchOpenToAll } from "@openllmrank/shared/gsc";

const HOME_TITLE = "AI Visibility Tool for ChatGPT, Claude & Gemini — $49/mo | OpenLLMRank";
const HOME_DESCRIPTION =
  "OpenLLMRank is an AI visibility tool that tracks how often ChatGPT, Claude, Gemini, Perplexity and Grok recommend your brand versus competitors, every week. Free snapshot; tracking from $49/mo.";

export const metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
  // Page-level openGraph/twitter replace the layout's objects (no deep merge),
  // so the shared fields are restated here.
  openGraph: {
    type: "website",
    url: "https://openllmrank.io",
    siteName: "openllmrank",
    locale: "en_US",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: HOME_TITLE, description: HOME_DESCRIPTION },
};

// Marketing landing page. Editorial long-scroll, mirrors the approved
// hero mockup at:
// ~/.gstack/projects/foodaka-openllmrank/designs/marketing-hero-20260517/variant-A.png
// Same visual system as packages/cli/src/core/render-html.ts.

const SITE_URL = "https://openllmrank.io";

// How many posts get a direct homepage link. Every post listed here is one hop
// from the only page Google has actually crawled — see the "Field notes"
// section below for why that matters.
const HOMEPAGE_POST_COUNT = 6;

// The four signals weekly tracking adds on top of the citation rate. Rendered
// as the "every week" section and mirrored into SoftwareApplication.featureList
// so engines reading JSON-LD see the same claims. Examples are illustrative.
const WEEKLY_FEATURES: {
  id: string;
  kicker: string;
  title: string;
  short: string;
  body: string;
  example: string;
  /** Illustrative rows drawn as the dashboard view for this signal. */
  panel: { head: string; rows: { main: string; sub: string; tag?: string; tone?: "new" | "gap" | "ok" }[] };
  link?: { href: string; label: string };
}[] = [
  {
    id: "rival-notes",
    kicker: "Rival notes",
    title: "Which competitor pages AI started citing",
    short: "a weekly diff of newly cited competitor pages and listicles",
    body: "Each run is compared with the last one. New competitor pages, comparison pages, and listicles that started getting cited are listed in your dashboard and your weekly email.",
    panel: {
      head: "Newly cited since last run",
      rows: [
        { main: "competitor-a.com/vs/your-brand", sub: "Perplexity, Gemini \u00b7 3 of your questions", tag: "New", tone: "new" },
        { main: "reviewblog.example/best-crm-tools-2026", sub: "ChatGPT, Claude \u00b7 2 questions", tag: "New", tone: "new" },
        { main: "competitor-b.com/pricing", sub: "Grok \u00b7 1 question", tag: "New", tone: "new" },
      ],
    },
    example: "\u201cCompetitor A\u2019s /vs/your-brand page is now cited by Perplexity and Gemini on 3 of your buying questions.\u201d",
  },
  {
    id: "query-fan-out",
    kicker: "Query fan-out",
    title: "The exact searches AI ran before answering",
    short: "the live web searches Gemini, OpenAI, and Claude ran for each prompt",
    body: "Grounded models search the web before they recommend anything, usually with different words than your buyer used. We capture those searches from Gemini, OpenAI, and Claude so you know which queries your pages have to win.",
    panel: {
      head: "Buyer asked: \u201cbest CRM for a small agency\u201d",
      rows: [
        { main: "CRM for agencies under 20 people pricing", sub: "Gemini searched" },
        { main: "best crm small marketing agency 2026 reviews", sub: "ChatGPT searched" },
        { main: "agency CRM comparison client pipeline", sub: "Claude searched" },
      ],
    },
    example: "Buyer asks: \u201cbest CRM for a small agency\u201d. Gemini searches: \u201cCRM for agencies under 20 people pricing\u201d.",
    link: { href: "/blog/what-is-query-fan-out", label: "What is query fan-out?" },
  },
  {
    id: "verified-outreach",
    kicker: "Verified outreach list",
    title: "Third-party pages to pitch, checked",
    short: "cited third-party pages fetched and checked for your brand and rivals",
    body: "We fetch the review sites and roundups AI cites most for your category and read the page. You get a list split into \u201cconfirmed missing\u201d and \u201calready mentions you\u201d, with the rivals each page names.",
    panel: {
      head: "Third-party pages AI cites for your category",
      rows: [
        { main: "reviewblog.example/best-crm-tools-2026", sub: "Names Competitor A and B", tag: "Missing", tone: "gap" },
        { main: "saasguide.example/top-agency-software", sub: "Names Competitor A", tag: "Missing", tone: "gap" },
        { main: "buyersdesk.example/crm-guide", sub: "Names you and Competitor B", tag: "On it", tone: "ok" },
      ],
    },
    example: "\u201cbest-crm-tools-2026 on a review blog: names Competitor A and B. Your brand: not on the page.\u201d",
  },
  {
    id: "comparison-gaps",
    kicker: "Comparison page gaps",
    title: "The /vs/ pages you are missing",
    short: "the exact comparison pages to publish when rivals win head-to-head prompts",
    body: "When a rival wins comparison questions, or its own /vs/ page gets cited, the action plan names the page you should publish, the buyer questions it must answer, and a prompt you can hand to your coding agent.",
    panel: {
      head: "Pages to publish",
      rows: [
        { main: "/vs/competitor-a", sub: "Lost 4 of 5 head-to-head questions \u00b7 prompt ready", tag: "Publish", tone: "gap" },
        { main: "/vs/competitor-b", sub: "Their /vs/ page is cited by 2 engines \u00b7 prompt ready", tag: "Publish", tone: "gap" },
      ],
    },
    example: "\u201cPublish /vs/competitor-a. Answer: pricing, migration, and who each is better for.\u201d",
  },
];

// Who this is and isn't for, said plainly. An honest "not yet" costs a
// signup that would have churned and reads as more credible than a pitch.
const FIT: { who: string; verdict: string; tone: "yes" | "no"; body: string; link?: { href: string; label: string } }[] = [
  {
    who: "You sell online and buyers compare options before they choose",
    verdict: "Yes",
    tone: "yes",
    body: "Software, a store or a service with real competitors. This is who the weekly tracking is built for.",
  },
  {
    who: "You run an agency or look after several brands",
    verdict: "Yes",
    tone: "yes",
    body: "One $49 subscription covers every brand you add: weekly runs on up to three, monthly beyond that.",
  },
  {
    who: "You want someone to write and ship the pages for you",
    verdict: "Not us",
    tone: "no",
    body: "We measure, show the evidence, and hand you the fix as a prompt for your coding agent. The writing and publishing stay with you or your agency.",
  },
  {
    who: "You are pre-launch, with no site to speak of yet",
    verdict: "Not yet",
    tone: "no",
    body: "AI has nothing of yours to cite. Run the free snapshot once you have a homepage that says what you sell.",
    link: { href: "/snapshot", label: "Free snapshot" },
  },
  {
    who: "You are a local business, like a clinic or a restaurant",
    verdict: "Probably not",
    tone: "no",
    body: "Local recommendations lean on your Google Business Profile and reviews. Start there; it is a different job from this one.",
  },
];

// Illustrative weekly citation rates for the hero's dashboard preview.
const TREND = [12, 14, 13, 18, 22, 21, 27, 31];
const TREND_POINTS = TREND.map((v, i) => `${8 + i * 43.4},${92 - v * 2.4}`).join(" ");

// What else is in the dashboard besides the weekly run.
const ALSO: { title: string; body: string }[] = [
  {
    title: "Question research",
    body: "Pulls Google and AI search demand for your category and groups it into buyer questions, so you track what people really ask.",
  },
  {
    title: "Every brand in one place",
    body: "Add a client or a second product and switch between them. One subscription covers them all.",
  },
  {
    title: "Fixes your coding agent can run",
    body: "Each recommendation comes as a prompt, and the agent plugin lets Claude Code read your results and check AI crawler access directly.",
  },
  {
    title: "The evidence, kept",
    body: "Every answer, cited source and search is stored with the run, so a number on the chart always leads back to what the engine said.",
  },
];

// Illustrative numbers for the Search Console section, labelled as such.
const GOOGLE_SAMPLE: { label: string; value: string; note: string }[] = [
  { label: "Google clicks, 28 days", value: "1,284", note: "up 38% on the 28 days before" },
  { label: "Shown in Google\u2019s AI answers", value: "11,400", note: "AI Overviews and AI Mode impressions" },
  { label: "Searches close to page one", value: "11", note: "ranking 5 to 20 with real demand" },
  { label: "Questions worth tracking in AI", value: "7", note: "real searches you don\u2019t track yet" },
];

export default function HomePage() {
  // The free Search Console start only exists when Google Search is open to
  // every signed-in user (GOOGLE_SEARCH_BETA_EMAILS="*"). Read at build time.
  const googleStart = googleSearchOpenToAll();
  const latestPosts = getAllPosts().slice(0, HOMEPAGE_POST_COUNT);

  // Entity schema for the site itself. The blog posts each ship Article +
  // FAQPage JSON-LD; the homepage had none, so nothing tied the pages to a
  // publisher.
  const siteJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "openllmrank",
        url: SITE_URL,
        description:
          "AI-search visibility analytics across five grounded AI providers.",
        sameAs: ["https://github.com/foodaka/openllmrank"],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: "openllmrank",
        url: SITE_URL,
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        // Prices stated as data so engines that read JSON-LD see the same
        // numbers as the pricing copy below. Keep in sync with the FAQ.
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: "openllmrank",
        url: SITE_URL,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        description:
          "Measures how often ChatGPT, Claude, Gemini, Perplexity, and Grok mention and cite your brand versus competitors, using grounded provider APIs.",
        featureList: WEEKLY_FEATURES.map((f) => `${f.title}: ${f.short}`),
        publisher: { "@id": `${SITE_URL}/#organization` },
        offers: [
          {
            "@type": "Offer",
            name: "Weekly tracking",
            price: "49.00",
            priceCurrency: "USD",
            priceSpecification: {
              "@type": "UnitPriceSpecification",
              price: "49.00",
              priceCurrency: "USD",
              unitCode: "MON",
            },
            url: `${SITE_URL}/wizard/brand`,
          },
          {
            "@type": "Offer",
            name: "One-time report",
            price: "79.00",
            priceCurrency: "USD",
            url: `${SITE_URL}/wizard/brand`,
          },
          {
            "@type": "Offer",
            name: "Free AI visibility snapshot",
            price: "0",
            priceCurrency: "USD",
            url: `${SITE_URL}/snapshot`,
          },
        ],
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(siteJsonLd) }}
      />
      <nav className="site-nav">
        <div className="wordmark"><BrandLogo /></div>
        <ul className="site-nav-links">
          <li>
            <a href="#how-it-works">How it works</a>
          </li>
          <li>
            <a href="#pricing">Pricing</a>
          </li>
          <li>
            <Link href="/snapshot">Free snapshot</Link>
          </li>
          <li>
            <Link href="/check">Free crawl check</Link>
          </li>
          <li>
            <Link href="/blog">Blog</Link>
          </li>
          <li>
            <a href="#faq">FAQ</a>
          </li>
          <li>
            {/* Deliberately a static link, not a session check: keeping this
                page statically rendered matters for SEO. /login redirects to
                /dashboard when a session already exists, so one link is
                correct whether you are signed in or not. */}
            <Link href="/login" className="nav-signin">
              Sign in
            </Link>
          </li>
        </ul>
      </nav>

      <main>
        <section className="hero wrap">
          <div className="hero-text">
            <span className="kicker">AI visibility tool</span>
            <h1 className="hero-headline">
              When buyers<br />ask ChatGPT,<br />does your brand<br /><em>make the shortlist?</em>
            </h1>
            <p className="hero-sub">
              OpenLLMRank is an AI visibility tool that tracks how often
              ChatGPT, Claude, Gemini, Perplexity and Grok recommend your
              brand versus competitors. Every week it shows who was named
              instead, the searches AI ran before answering, and which rival
              pages it started citing.
            </p>
            {/* A plain GET form: works without JavaScript and keeps this page
                static. /snapshot prefills its own form from ?website=. */}
            <form className="hero-start" action="/snapshot" method="get">
              <label htmlFor="hero-website" className="hero-start-label">Your website</label>
              <div className="hero-start-row">
                <input
                  id="hero-website"
                  name="website"
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  spellCheck={false}
                  placeholder="yoursite.com"
                  maxLength={200}
                  required
                />
                <button type="submit" className="btn-primary">Get a free AI snapshot</button>
              </div>
            </form>
            <p className="hero-actions">
              <Link href="/wizard/brand" className="btn-text">
                Or start tracking &mdash; $49/month
              </Link>
            </p>
            <p className="hero-plan-note">Free snapshot, no card{googleStart ? <>, or <a href="#google-search">start free from Search Console</a></> : null}. Weekly tracking is $49/month.</p>
          </div>

            <div className="report-providers" aria-label="AI providers asked in every run">
              <span className="kicker">Every run asks all five</span>
              <ul>
                <li>
                  <img className="provider-logo" src="/providers/openai.svg" alt="" width="24" height="24" />
                  <strong>OpenAI</strong>
                </li>
                <li>
                  <img className="provider-logo" src="/providers/anthropic.svg" alt="" width="24" height="24" />
                  <strong>Anthropic</strong>
                </li>
                <li>
                  <img className="provider-logo" src="/providers/google-gemini.svg" alt="" width="24" height="24" />
                  <strong>Google Gemini</strong>
                </li>
                <li>
                  <img className="provider-logo" src="/providers/perplexity.svg" alt="" width="24" height="24" />
                  <strong>Perplexity</strong>
                </li>
                <li>
                  <img className="provider-logo" src="/providers/xai.svg" alt="" width="24" height="24" />
                  <strong>xAI Grok</strong>
                </li>
              </ul>
            </div>

          <aside className="hero-sample" aria-label="Illustrative dashboard preview">
            <div className="sample-masthead">
              <span className="kicker">Your dashboard</span>
              <span className="sample-badge">Illustrative sample</span>
            </div>
            <div className="sample-score">
              <div><strong>31<span>%</span></strong><span className="sample-caption">Citation rate this week</span></div>
              <p><b>Up from 12%</b><br />eight weekly runs ago</p>
            </div>
            <svg className="sample-trend" viewBox="0 0 320 96" role="img" aria-label="Illustrative chart: citation rate rising from 12% to 31% over eight weekly runs">
              <line x1="8" y1="92" x2="312" y2="92" className="sample-trend-axis" />
              <polyline points={TREND_POINTS} className="sample-trend-line" />
              <circle cx={8 + 7 * 43.4} cy={92 - 31 * 2.4} r="4" className="sample-trend-dot" />
            </svg>
            <div className="sample-rankings" aria-label="Illustrative citation rates">
              <div className="sample-ranking own"><span>Your brand</span><div className="sample-track"><span style={{ width: "31%" }} /></div><strong>31%</strong></div>
              <div className="sample-ranking"><span>Competitor A</span><div className="sample-track"><span style={{ width: "64%" }} /></div><strong>64%</strong></div>
              <div className="sample-ranking"><span>Competitor B</span><div className="sample-track"><span style={{ width: "41%" }} /></div><strong>41%</strong></div>
            </div>
            <div className="sample-takeaway">
              <span className="kicker">New this week</span>
              <p>Competitor A&rsquo;s /vs/your-brand page is now cited by Perplexity and Gemini on 3 of your questions.</p>
              <a href="#every-week">See what else is inside <span aria-hidden="true">↓</span></a>
            </div>
          </aside>
        </section>

        <section id="how-it-works" className="wrap">
          <hr className="rule" />
          <span className="kicker">How it works</span>
          <h2 className="section-headline">
            Set it up once. It reports back every week.
          </h2>

          <div className="steps">
            <article className="step">
              <span className="step-num">01</span>
              <h3>Give us your website</h3>
              <p>
                We read it and draft your competitors and the buying
                questions your customers ask AI. You edit the list. It takes
                about three minutes.
              </p>
            </article>
            <article className="step">
              <span className="step-num">02</span>
              <h3>We ask all five engines, every week</h3>
              <p>
                Each question goes three times through current OpenAI,
                Anthropic, Google Gemini, Perplexity, and xAI Grok models
                with web search on. We keep every answer, every cited source,
                and the searches the engine ran.
              </p>
            </article>
            <article className="step">
              <span className="step-num">03</span>
              <h3>You see what changed</h3>
              <p>
                The first results land within fifteen minutes. After that the
                dashboard charts your citation rate run over run, and a
                weekly email lists what moved: rival pages newly cited,
                third-party pages to pitch, and the pages to publish next.
              </p>
            </article>
          </div>
        </section>

        <section id="every-week" className="wrap">
          <hr className="rule" />
          <span className="kicker">Inside the dashboard</span>
          <h2 className="section-headline">
            Not just a score. The reasons why.
          </h2>
          <p className="section-sub">
            A citation rate tells you that you&rsquo;re losing. These four tell
            you to whom, on which pages, and what to publish next.
          </p>
          <div className="features">
            {WEEKLY_FEATURES.map((f) => (
              <article key={f.id} id={f.id} className="feature">
                <div className="feature-text">
                  <span className="kicker">{f.kicker}</span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                  {f.link ? (
                    <Link href={f.link.href} className="feature-link">
                      {f.link.label} &rarr;
                    </Link>
                  ) : null}
                </div>
                <div className="panel" aria-label={`Illustrative dashboard view: ${f.kicker}`}>
                  <div className="sample-masthead">
                    <span className="panel-head">{f.panel.head}</span>
                    <span className="sample-badge">Illustrative</span>
                  </div>
                  <ul>
                    {f.panel.rows.map((r) => (
                      <li key={r.main}>
                        <span className="panel-main">{r.main}</span>
                        <span className="panel-sub">{r.sub}</span>
                        {r.tag ? <span className={`panel-tag panel-${r.tone}`}>{r.tag}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>

          <h3 className="also-title">Also in the dashboard</h3>
          <dl className="also">
            {ALSO.map((a) => (
              <div key={a.title}>
                <dt>{a.title}</dt>
                <dd>{a.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        {googleStart ? (
          <section id="google-search" className="wrap">
            <hr className="rule" />
            <span className="kicker">Google Search &middot; free, no card</span>
            <h2 className="section-headline">Start with what Google already knows.</h2>
            <p className="section-sub">
              Connect Search Console and your Google data sits next to your AI
              citations: 16 months of history, synced every night. It shows
              which pages Google&rsquo;s own AI answers already use, which
              searches are one push from page one, and which real searches to
              track as questions in ChatGPT and the rest.
            </p>
            <div className="google-sample" aria-label="Illustrative Search Console data">
              <div className="sample-masthead">
                <span className="kicker">Inside Google Search</span>
                <span className="sample-badge">Illustrative sample</span>
              </div>
              <dl>
                {GOOGLE_SAMPLE.map((g) => (
                  <div key={g.label}>
                    <dt>{g.label}</dt>
                    <dd>
                      <strong>{g.value}</strong>
                      <span>{g.note}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <p className="hero-actions">
              <Link href="/login?next=/dashboard/brands/new" className="btn-primary">
                Connect Search Console &mdash; free
              </Link>
              <span className="muted">Read-only access. Disconnecting deletes everything we imported.</span>
            </p>
          </section>
        ) : null}

        <section id="pricing" className="wrap">
          <hr className="rule" />
          <span className="kicker">Pricing</span>
          <h2 className="section-headline">Look for free. Pay when you want it watched.</h2>
          <div className="plans">
            <article className="plan">
              <span className="kicker">Free snapshot</span>
              <p className="plan-price">$0</p>
              <p>
                One look at who the five engines recommend for your buyers&rsquo;
                questions. No card.{googleStart ? " Search Console data is free too." : ""}
              </p>
              <Link href="/snapshot" className="btn-text">Get a free snapshot &rarr;</Link>
            </article>
            <article className="plan plan-main">
              <span className="kicker">Weekly tracking</span>
              <p className="plan-price">$49<span> a month</span></p>
              <p>
                Your first run today, then a fresh one every week, the
                dashboard, and the weekly email. Weekly on up to three brands,
                monthly beyond that. Cancel any time.
              </p>
              <Link href="/wizard/brand" className="btn-primary">Start tracking</Link>
            </article>
            <article className="plan">
              <span className="kicker">One report</span>
              <p className="plan-price">$79<span> once</span></p>
              <p>
                A single run as an emailed report, within fifteen minutes.
                No dashboard or trend. Refunded automatically if we
                can&rsquo;t generate it.
              </p>
              <Link href="/sample-report.html" className="btn-text">Open a sample report &rarr;</Link>
            </article>
          </div>
        </section>

        <section id="fit" className="wrap">
          <hr className="rule" />
          <span className="kicker">Is this for you?</span>
          <h2 className="section-headline">We&rsquo;d rather say no than take $49 that won&rsquo;t pay you back.</h2>
          <div className="fit">
            {FIT.map((f) => (
              <article key={f.who} className="fit-row">
                <h3>{f.who}</h3>
                <p>
                  <strong className={`fit-verdict fit-${f.tone}`}>{f.verdict}.</strong> {f.body}
                  {f.link ? <> <Link href={f.link.href}>{f.link.label} &rarr;</Link></> : null}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section id="faq" className="wrap">
          <hr className="rule" />
          <span className="kicker">Frequently asked</span>
          <h2 className="section-headline">Questions worth asking.</h2>

          <dl className="faq">
            <dt>What does it cost?</dt>
            <dd>
              Tracking is $49 a month: your first run today, a fresh run
              every week across all five engines including Claude, Gemini,
              and Grok, and a dashboard that shows whether your citation rate
              is moving. Weekly runs cover up to three brands; past that the
              schedule is monthly. Cancel any time from the billing portal. A
              single report is $79 if you only want a snapshot.
            </dd>

            <dt>What do I see in the dashboard?</dt>
            <dd>
              Your citation rate over time, per question and per engine, next
              to each competitor&rsquo;s. Under that: the pages AI cited, the
              searches it ran, what changed since the last run, and a
              prioritized list of pages to publish or pitch. The first run
              finishes within fifteen minutes, and each week&rsquo;s changes
              are also emailed to you.
            </dd>

            <dt>Why not just ask ChatGPT myself?</dt>
            <dd>
              You can. But AI answers vary run to run, web search
              results shift, and a single conversation is a sample size of
              one. We run your prompts multiple times across multiple models
              with web search, then parse every response for brand mentions.
              You get the trend, not the anecdote.
            </dd>

            <dt>Is this exactly what I will see in the ChatGPT or Claude app?</dt>
            <dd>
              No, and any honest visibility tool should say so. We query the
              providers&rsquo; grounded APIs. Consumer apps can use different model
              versions, system instructions, rollouts, and personalization.
              The numbers are a reproducible directional benchmark, not a promise
              that every user will receive the same answer.
            </dd>

            <dt>Why track instead of buying one report?</dt>
            <dd>
              A single run is a snapshot with sampling noise in it. The
              question that matters is whether the pages you ship move the
              number, and that takes a second run to answer. Tracking re-runs
              the same questions every week and charts the answer; a one-off
              report is there for a quick look, or use the open-source CLI to
              run it on your own schedule.
            </dd>

            <dt>Is the underlying CLI open source?</dt>
            <dd>
              Yes. The full <a href="https://github.com/foodaka/openllmrank">openllmrank CLI</a> is
              MIT-licensed on npm. Bring your own OpenAI, Anthropic, Gemini,
              Perplexity, or xAI key
              and you can self-host the entire system for the cost of a few
              API calls. We charge for the hosted version because most
              marketing leads can&rsquo;t (and shouldn&rsquo;t need to) run
              a CLI.
            </dd>

            <dt>Can I see what ChatGPT and Gemini actually search for?</dt>
            <dd>
              Yes. Before a grounded model answers, it runs its own web
              searches &mdash; often several, worded differently from the
              buyer&rsquo;s question. That is query fan-out. Gemini, OpenAI,
              and Claude return those searches in their API responses, and we
              store them with every answer, so the dashboard shows the exact
              queries behind each recommendation. Those are the queries your
              pages need to rank for.{" "}
              <Link href="/blog/what-is-query-fan-out">How query fan-out works</Link>.
            </dd>

            <dt>How do I know which competitor pages AI is citing?</dt>
            <dd>
              Every run records each source URL the engines cite. Weekly
              tracking compares this run with the last and lists the rival
              pages, comparison pages, and listicles that newly started
              getting cited. That goes into the dashboard and the weekly
              email, so you see a competitor&rsquo;s new page working before
              it shows up in your pipeline.
            </dd>

            <dt>Which review sites and listicles should I pitch?</dt>
            <dd>
              The ones AI already cites for your category that don&rsquo;t
              mention you. We fetch the top cited third-party pages and read
              them, so the outreach list separates &ldquo;confirmed
              missing&rdquo; from &ldquo;already mentions you&rdquo;. That
              saves you emailing an editor about a page you&rsquo;re already on.
            </dd>

            <dt>What if my brand has zero citations?</dt>
            <dd>
              Then the first run is the most useful one you&rsquo;ll get. We&rsquo;ll
              show you exactly which competitors are getting cited, on which
              prompts, and — when the provider returns source citations —
              which pages may be contributing. The
              empty state is the value &mdash; you can&rsquo;t fix what you
              can&rsquo;t see.
            </dd>

            <dt>Do I need an agency to get recommended by AI?</dt>
            <dd>
              Not to find out where you stand. Agencies that do this work
              start with the same audit: buyer questions tested across the AI
              assistants, a map of who gets cited instead of you, and the
              pages to publish. That is what tracking gives you, every week,
              for $49 a month. If you then want someone to write and ship the
              pages, hire them with the evidence in hand.
            </dd>
            {googleStart ? (
              <>
                <dt>Does it connect to Google Search Console?</dt>
                <dd>
                  Yes, and that part is free. Connect a property with read-only
                  access and you get your clicks, impressions and positions,
                  Google&rsquo;s AI Overviews and AI Mode data, and the real
                  searches worth tracking as AI questions.{" "}
                  <Link href="/login?next=/dashboard/brands/new">Connect Search Console</Link>.
                </dd>
              </>
            ) : null}
          </dl>
        </section>

        {/* Free tool: top-of-funnel entry for the paid report. The crawl
            check was born from this site's own "Discovered — currently not
            indexed" incident (see the blog post of the same name). */}
        <section id="crawl-check" className="wrap">
          <hr className="rule" />
          <span className="kicker">Free tool &middot; no signup</span>
          <h2 className="section-headline">Is your site invisible?</h2>
          <p className="section-sub">
            Our own blog sat unindexed for months because broken internal
            links severed the crawl paths &mdash; and nothing warned us. The
            free crawl check walks your site the way Googlebot does and shows
            you every orphan page, broken internal link, and blocked AI
            crawler in about a minute. Fixes ship as a copy-paste prompt for
            your coding agent.
          </p>
          <p className="hero-actions">
            <Link href="/check" className="btn-primary">
              Check my site &mdash; free
            </Link>
            <Link href="/blog/discovered-currently-not-indexed" className="btn-text">
              Read the story behind it
            </Link>
          </p>
        </section>

        {/* Direct links to every post. The nav and footer only ever pointed at
            /blog, which left each post two hops from the homepage behind a hub
            page Google had not crawled — the whole blog showed up in Search
            Console as "Discovered, currently not indexed". These links put each
            post one hop from the only URL with any crawl history. */}
        <section id="field-notes" className="wrap">
          <hr className="rule" />
          <span className="kicker">From the blog</span>
          <h2 className="section-headline">Field notes on AI search.</h2>
          <p className="section-sub">
            Working notes on answer engine optimization &mdash; how ChatGPT,
            Perplexity, and Gemini decide which brands to recommend, and what
            the data actually shows.
          </p>

          <ul className="home-posts">
            {latestPosts.map((post) => (
              <li key={post.slug}>
                <Link href={`/blog/${post.slug}`}>{post.title}</Link>
                <p>{post.description}</p>
                <span className="home-post-meta">{post.readingTime}</span>
              </li>
            ))}
          </ul>

          <p>
            <Link href="/blog" className="btn-text">
              Read all field notes &rarr;
            </Link>
          </p>
        </section>

        <section className="wrap cta-final">
          <hr className="rule" />
          <h2 className="section-headline">See where you stand this week.</h2>
          <p>
            <Link href="/wizard/brand" className="btn-primary">
              Start tracking &mdash; $49/month
            </Link>
          </p>
          <p className="muted">
            Not sure yet? <Link href="/snapshot">Get a free snapshot first</Link>.
          </p>
        </section>

        <footer className="wrap site-footer">
          <span className="muted">
            openllmrank &middot; Privacy-friendly, open-source analytics for AI search visibility &middot;{" "}
            <Link href="/login">Sign in</Link> &middot;{" "}
            <Link href="/snapshot">Free AI snapshot</Link> &middot;{" "}
            <Link href="/check">Free crawl check</Link> &middot;{" "}
            <Link href="/blog">Blog</Link> &middot;{" "}
            <Link href="/alternatives">Compare tools</Link> &middot;{" "}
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
        }
        .site-nav-links {
          list-style: none;
          margin: 0;
          padding: 0;
          display: flex;
          gap: 24px;
        }
        .site-nav-links a {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          font-size: 14px;
          color: var(--ink);
        }
        .site-nav-links a:hover {
          color: var(--accent);
          border-bottom-color: var(--accent);
        }
        .site-nav-links a.nav-signin {
          color: var(--accent);
          font-weight: 600;
        }

        .hero {
          display: grid;
          grid-template-columns: 1.16fr 1fr;
          column-gap: 64px;
          row-gap: 48px;
          padding-top: 64px;
          padding-bottom: 48px;
          align-items: center;
        }
        .hero-text { grid-column: 1; grid-row: 1; }
        .hero-headline { font-size: clamp(44px, 4.8vw, 64px); line-height: 1.02; letter-spacing: -.025em; margin: 20px 0 24px; }
        .hero-headline em { color: var(--accent); font-weight: 500; }
        .hero-sub { font-size: 18px; color: var(--muted); max-width: 480px; margin-bottom: 28px; line-height: 1.6; }
        .hero-actions { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
        .hero-plan-note { color: var(--muted); font-size: 14px; margin: 16px 0 0; }
        .report-providers { grid-column: 1 / -1; grid-row: 2; display: flex; align-items: center; gap: 40px; padding: 28px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
        .report-providers > .kicker { max-width: 130px; flex-shrink: 0; line-height: 1.6; }
        .report-providers ul { flex: 1; list-style: none; margin: 0; padding: 0; display: flex; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
        .report-providers li { display: flex; align-items: center; gap: 8px; min-height: 36px; }
        .provider-logo { display: block; width: 20px; height: 20px; flex: 0 0 20px; }
        .report-providers strong { font-family: var(--font-display); font-size: 18px; font-weight: 500; }
        .hero-sample { grid-column: 2; grid-row: 1; background: var(--paper); border: 1px solid var(--line); border-top: 3px solid var(--accent); border-radius: 3px; padding: 28px; box-shadow: 8px 8px 0 var(--soft); }
        .sample-masthead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .sample-badge { color: var(--muted); font-size: 12px; }
        .sample-question { font-family: var(--font-display); font-size: 28px; line-height: 1.2; margin: 24px 0; color: var(--ink); }
        .sample-score { display: flex; align-items: flex-end; gap: 24px; padding-bottom: 24px; border-bottom: 1px solid var(--line); }
        .sample-score strong { display: block; font-family: var(--font-display); font-size: 68px; line-height: 1; font-weight: 500; letter-spacing: -.04em; color: var(--accent); }
        .sample-score strong span { font-size: 36px; margin-left: 4px; }
        .sample-caption { display: block; color: var(--muted); font-size: 13px; margin-top: 8px; }
        .sample-score p { font-size: 13px; color: var(--muted); margin: 0 0 2px; line-height: 1.5; }
        .sample-score b { font-weight: 500; color: var(--loss); }
        .sample-score { margin-top: 20px; padding-bottom: 16px; border-bottom: 0; }
        .sample-score b { color: var(--accent); }
        .sample-trend { display: block; width: 100%; height: auto; border-bottom: 1px solid var(--line); padding-bottom: 20px; }
        .sample-trend-axis { stroke: var(--line); stroke-width: 1; }
        .sample-trend-line { fill: none; stroke: var(--accent); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
        .sample-trend-dot { fill: var(--accent); }
        .sample-rankings { display: grid; gap: 16px; padding: 24px 0; }
        .sample-ranking { display: grid; grid-template-columns: 108px 1fr 34px; gap: 12px; align-items: center; font-size: 14px; color: var(--muted); }
        .sample-ranking strong { color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; font-weight: 500; }
        .sample-ranking.own > span { color: var(--accent); font-weight: 500; }
        .sample-track { height: 7px; border-radius: 2px; background: var(--soft); overflow: hidden; }
        .sample-track span { display: block; height: 100%; background: var(--accent-2); border-radius: 2px; }
        .sample-ranking.own .sample-track span { background: var(--accent); }
        .sample-takeaway { border-top: 1px solid var(--line); padding-top: 20px; }
        .sample-takeaway p { font-size: 16px; line-height: 1.5; margin: 8px 0; }
        .sample-takeaway a { display: inline-flex; align-items: center; gap: 12px; min-height: 44px; font-size: 14px; font-weight: 500; }

        .section-headline {
          font-size: 44px;
          line-height: 1.05;
          margin: 12px 0 24px;
          max-width: 720px;
        }
        .section-sub {
          font-size: 18px;
          color: var(--muted);
          max-width: 720px;
        }

        .steps {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 48px;
          margin-top: 28px;
        }
        .step {
          display: block;
        }
        .step-num {
          font-family: var(--font-display);
          font-size: 32px;
          color: var(--accent);
          display: block;
          margin-bottom: 12px;
        }
        .step h3 {
          font-size: 22px;
          margin-bottom: 12px;
        }
        .step p {
          color: var(--muted);
          font-size: 16px;
        }

        .features { margin-top: 16px; }
        .feature {
          display: grid;
          grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
          gap: 48px;
          align-items: start;
          padding: 32px 0;
          border-top: 1px solid var(--line);
          scroll-margin-top: 24px;
        }
        .feature h3 { font-size: 26px; line-height: 1.15; margin: 10px 0 12px; }
        .feature p { color: var(--muted); font-size: 16px; line-height: 1.6; margin: 0 0 10px; }
        .panel { background: var(--paper); border: 1px solid var(--line); border-top: 3px solid var(--accent); border-radius: 3px; padding: 18px 20px 6px; }
        .panel-head { font-family: var(--font-display); font-size: 17px; line-height: 1.3; color: var(--ink); }
        .panel ul { list-style: none; margin: 12px 0 0; padding: 0; }
        .panel li { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 16px; row-gap: 2px; align-items: center; padding: 12px 0; border-top: 1px solid var(--line); }
        .panel-main { grid-column: 1; font-size: 15px; font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
        .panel-sub { grid-column: 1; font-size: 13px; color: var(--muted); }
        .panel-tag { grid-column: 2; grid-row: 1 / span 2; font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
        .panel-new, .panel-ok { color: var(--accent); }
        .panel-gap { color: var(--accent-2); }
        .feature-link { display: inline-flex; align-items: center; min-height: 44px; font-size: 14px; font-weight: 500; }

        .hero-start { margin: 0 0 12px; max-width: 480px; }
        .hero-start-label { display: block; font-size: 14px; color: var(--muted); margin-bottom: 6px; }
        .hero-start-row { display: flex; gap: 10px; }
        .hero-start input {
          flex: 1; min-width: 0; min-height: 48px; padding: 10px 14px;
          font: inherit; font-size: 17px; color: var(--ink);
          background: var(--paper, #fff); border: 1px solid var(--line); border-radius: 4px;
        }
        .hero-start input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .hero-start .btn-primary { flex-shrink: 0; white-space: nowrap; cursor: pointer; }

        .google-sample { margin: 28px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); padding: 20px 0 4px; }
        .google-sample dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; margin: 16px 0 0; }
        .google-sample dl > div { padding: 0 20px 16px 0; }
        .google-sample dl > div + div { border-left: 1px solid var(--line); padding-left: 20px; }
        .google-sample dt { font-size: 13px; color: var(--muted); }
        .google-sample dd { margin: 4px 0 0; }
        .google-sample dd strong { display: block; font-family: var(--font-display); font-weight: 500; font-size: 36px; line-height: 1.1; font-variant-numeric: tabular-nums; }
        .google-sample dd span { display: block; font-size: 13px; color: var(--muted); margin-top: 4px; }
        #google-search .hero-actions .muted { font-size: 14px; }

        .also-title { font-size: 24px; margin: 40px 0 0; }
        .also { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 32px; margin: 16px 0 0; border-top: 1px solid var(--line); padding-top: 20px; }
        .also dt { font-family: var(--font-display); font-size: 19px; line-height: 1.2; color: var(--ink); }
        .also dd { margin: 8px 0 0; color: var(--muted); font-size: 15px; line-height: 1.6; }

        .plans { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 8px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
        .plan { padding: 28px 32px 28px 0; display: flex; flex-direction: column; align-items: flex-start; }
        .plan + .plan { border-left: 1px solid var(--line); padding-left: 32px; }
        .plan-main { border-top: 3px solid var(--accent); margin-top: -1px; }
        .plan-price { font-family: var(--font-display); font-size: 52px; line-height: 1; font-weight: 500; letter-spacing: -.03em; color: var(--ink); margin: 14px 0 14px; }
        .plan-price span { font-size: 18px; letter-spacing: 0; color: var(--muted); }
        .plan p:not(.plan-price) { color: var(--muted); font-size: 16px; line-height: 1.6; margin: 0 0 18px; flex: 1; }
        .plan .btn-text { display: inline-flex; align-items: center; min-height: 44px; }

        .fit { margin-top: 8px; max-width: 860px; }
        .fit-row { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 32px; padding: 22px 0; border-top: 1px solid var(--line); }
        .fit-row h3 { font-size: 22px; line-height: 1.2; margin: 0; }
        .fit-row p { color: var(--muted); font-size: 16px; line-height: 1.6; margin: 0; }
        .fit-verdict { font-weight: 600; }
        .fit-yes { color: var(--accent); }
        .fit-no { color: var(--accent-2); }

        .faq dt {
          font-family: var(--font-display);
          font-size: 22px;
          margin-top: 32px;
          margin-bottom: 12px;
          color: var(--ink);
        }
        .faq dt:first-child { margin-top: 16px; }
        .faq dd {
          margin-left: 0;
          color: var(--muted);
          font-size: 17px;
          line-height: 1.6;
          max-width: 720px;
        }

        /* Homepage post list — mirrors .post-list-item in the blog layout so
           the two surfaces read as the same publication. */
        .home-posts {
          list-style: none;
          margin: 8px 0 32px;
          padding: 0;
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 0 48px;
        }
        .home-posts li {
          padding: 28px 0;
          border-top: 1px solid var(--line);
        }
        .home-posts a {
          font-family: var(--font-display);
          font-size: 22px;
          line-height: 1.15;
          color: var(--ink);
          border-bottom: none;
        }
        .home-posts a:hover { color: var(--accent); }
        .home-posts p {
          color: var(--muted);
          font-size: 16px;
          line-height: 1.6;
          margin: 10px 0 8px;
        }
        .home-post-meta {
          font-size: 13px;
          color: var(--muted);
          font-variant-numeric: tabular-nums;
        }

        .cta-final { padding-bottom: 96px; }
        .cta-final h2 { margin-bottom: 28px; }

        .site-footer {
          padding-top: 24px;
          padding-bottom: 48px;
          border-top: 1px solid var(--line);
          color: var(--muted);
          font-size: 14px;
        }

        @media (max-width: 820px) {
          .hero {
            grid-template-columns: 1fr;
            gap: 32px;
            padding-top: 32px;
          }
          .hero-headline { font-size: clamp(36px, 8vw, 52px); }
          .hero-text, .hero-sample, .report-providers { grid-column: 1; grid-row: auto; }
          .hero-sample { order: 2; padding: 24px; margin-right: 8px; }
          .hero-text { order: 1; }
          .report-providers { order: 3; display: block; padding: 24px 0; }
          .report-providers > .kicker { max-width: none; }
          .report-providers ul { display: grid; margin-top: 16px; gap: 12px 20px; }
          .sample-score { gap: 16px; }
          .sample-question { font-size: 26px; }
          .sample-ranking { grid-template-columns: 100px 1fr 34px; gap: 8px; }
          .hero-actions { flex-direction: column; align-items: flex-start; }
          .report-providers ul { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .btn-primary { width: 100%; text-align: center; }
          .site-nav { display: block; padding: 20px 16px 0; }
          .site-nav-links { flex-wrap: wrap; gap: 0 20px; margin-top: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
          .site-nav-links a { font-size: 14px; }
          .site-nav-links li:last-child { margin-left: auto; }
          .section-headline { font-size: 32px; }
          .steps { grid-template-columns: 1fr; gap: 32px; }
          .home-posts { grid-template-columns: 1fr; gap: 0; }
          .feature { grid-template-columns: 1fr; gap: 20px; padding: 28px 0; }
          .hero-start-row { flex-direction: column; }
          .google-sample dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .google-sample dl > div:nth-child(odd) { border-left: 0; padding-left: 0; }
          .google-sample dl > div:nth-child(n+3) { border-top: 1px solid var(--line); padding-top: 16px; }
          .fit-row { grid-template-columns: 1fr; gap: 8px; }
          .also { grid-template-columns: 1fr; gap: 20px; }
          .plans { grid-template-columns: 1fr; }
          .plan { padding: 24px 0; }
          .plan + .plan { border-left: 0; padding-left: 0; border-top: 1px solid var(--line); }
          .plan-main { border-top: 3px solid var(--accent); }
        }
      `}</style>
    </>
  );
}
