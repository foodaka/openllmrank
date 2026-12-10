// The openllmrank blog registry.
//
// Traffic-acquisition strategy: rank for the emerging "AEO / AI-search
// visibility" category while it is still under-covered, and — because that is
// literally what this product measures — write each post to be the source an
// LLM quotes. Every post ships Article + FAQPage JSON-LD, an extractable
// opening definition, question-shaped H2s, and a structured comparison table.
//
// To add a post: append an entry here (newest last is fine — the index sorts
// by date), create app/blog/<slug>/page.tsx, and wire related slugs below.
//
// Roadmap (not yet written — add as they ship):
//   - how-chatgpt-picks-brands   "How does ChatGPT decide which brands to recommend?"
//   - llms-txt-explained         "llms.txt explained: does it actually work?"
//   - state-of-ai-search-2026    original-research / data post (run via the CLI)

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  date: string; // ISO YYYY-MM-DD
  dateModified?: string;
  readingTime: string;
  tags: string[];
  keywords: string[];
}

export const posts: BlogPost[] = [
  {
    slug: "what-is-query-fan-out",
    title: "What Is Query Fan-Out? The Searches AI Runs Before It Recommends You",
    description:
      "Query fan-out is how AI search engines split one buyer question into several web searches before answering. Here's how it works in Google AI Mode, Gemini, ChatGPT, and Claude, how to see the real queries, and how to write pages that win them.",
    date: "2026-12-10",
    readingTime: "8 min read",
    tags: ["AEO", "AI Search", "Query Fan-Out", "Fundamentals"],
    keywords: [
      "query fan-out",
      "what is query fan-out",
      "query fan out seo",
      "google ai mode query fan-out",
      "what does chatgpt search for",
      "gemini webSearchQueries",
      "ai search queries",
      "fan-out queries",
      "how ai search works",
    ],
  },
  {
    slug: "state-of-ai-search-2026",
    title:
      "State of AI Search 2026: We Asked 5 AI Engines to Recommend Software",
    description:
      "We ran 10 buying questions through ChatGPT, Claude, Gemini, Perplexity, and Grok — 3 times each, 150 grounded answers — and counted every brand they named. Every category had a locked shortlist, well-known challengers flickered, and 11 real brands were never named once.",
    date: "2026-07-16",
    dateModified: "2026-09-23",
    readingTime: "11 min read",
    tags: ["Data", "AI Search", "Research", "AEO"],
    keywords: [
      "state of ai search",
      "ai search visibility study",
      "what does chatgpt recommend",
      "ai brand recommendations data",
      "which brands does ai recommend",
      "ai search benchmark",
      "chatgpt vs perplexity recommendations",
      "generative engine optimization research",
    ],
  },
  {
    slug: "which-sources-do-ai-engines-cite",
    title: "Which Sources Do AI Engines Cite When Recommending Software?",
    description:
      "Across 150 grounded AI answers, we logged every source the engines cited. The pattern is clear: AI recommendations run downstream of review sites, listicles, and niche blogs — not your own homepage. Here are the domains that get cited most.",
    date: "2026-07-16",
    dateModified: "2026-09-23",
    readingTime: "7 min read",
    tags: ["Data", "Sources", "AI Search", "AEO"],
    keywords: [
      "what sources does ai cite",
      "ai citations sources",
      "which websites does chatgpt cite",
      "perplexity sources",
      "get cited by ai",
      "g2 ai citations",
      "ai search sources study",
      "how ai picks sources",
    ],
  },
  {
    slug: "what-is-aeo",
    title: "What Is AEO (Answer Engine Optimization)?",
    description:
      "AEO is the practice of getting your brand recommended inside AI answers from ChatGPT, Perplexity, Gemini, and other answer engines. Here's what it is, how it differs from SEO, and how to start.",
    date: "2026-07-16",
    dateModified: "2026-07-16",
    readingTime: "9 min read",
    tags: ["AEO", "AI Search", "GEO", "Fundamentals"],
    keywords: [
      "aeo",
      "answer engine optimization",
      "what is aeo",
      "aeo vs seo",
      "generative engine optimization",
      "geo",
      "ai search visibility",
      "get cited by chatgpt",
      "brand visibility in ai",
    ],
  },
  {
    slug: "geo-vs-seo-vs-aeo",
    title: "GEO vs SEO vs AEO: What's the Difference?",
    description:
      "SEO earns a ranking, AEO earns a citation, and GEO is another name for the same thing. Here's a plain-English breakdown of how the three overlap, where they diverge, and which to invest in.",
    date: "2026-07-16",
    dateModified: "2026-09-23",
    readingTime: "8 min read",
    tags: ["GEO", "SEO", "AEO", "Fundamentals"],
    keywords: [
      "geo vs seo",
      "aeo vs seo",
      "geo vs aeo",
      "seo vs aeo vs geo",
      "generative engine optimization vs seo",
      "difference between seo and aeo",
      "answer engine optimization vs seo",
    ],
  },
  {
    slug: "how-to-get-mentioned-in-chatgpt",
    title: "How to Get Cited by ChatGPT (and Mentioned, and Recommended)",
    description:
      "A step-by-step guide to getting cited by ChatGPT: the difference between a citation, a mention and a recommendation, how ChatGPT picks its sources, the content it quotes, and how to measure whether it's working.",
    date: "2026-07-16",
    dateModified: "2026-12-10",
    readingTime: "11 min read",
    tags: ["ChatGPT", "AEO", "How-to", "AI Search"],
    keywords: [
      "how to get cited by chatgpt",
      "get cited by chatgpt",
      "how to get mentioned in chatgpt",
      "how to get recommended by chatgpt",
      "rank in chatgpt",
      "chatgpt brand recommendations",
      "appear in chatgpt answers",
      "chatgpt seo",
      "how to show up in chatgpt",
      "optimize for chatgpt",
    ],
  },
  {
    slug: "best-ai-search-visibility-tools",
    title: "AI Search Visibility Tools Compared: Pricing & Features",
    description:
      "Compare openllmrank, Profound, Athena HQ, and Ahrefs Brand Radar by published pricing, engine coverage, measurement methods, and evidence. Updated September 2026.",
    date: "2026-07-16",
    dateModified: "2026-09-23",
    readingTime: "6 min read",
    tags: ["Tools", "Comparison", "AEO", "AI Search"],
    keywords: [
      "best ai search visibility tools",
      "ai visibility tracking tools",
      "aeo tools",
      "geo tools",
      "profound vs athena",
      "brand visibility ai tools",
      "ai brand monitoring",
      "chatgpt visibility tracker",
    ],
  },
  {
    slug: "discovered-currently-not-indexed",
    title:
      "Discovered — Currently Not Indexed: The Silent Cause Nobody Checks",
    description:
      "Our blog sat invisible in Google for months with every post stuck at \"Discovered — currently not indexed.\" The cause wasn't content quality or crawl budget — it was broken internal links severing the crawl paths. Here's how to diagnose it in 60 seconds, and why the same failure hides you from AI crawlers too.",
    date: "2026-08-15",
    dateModified: "2026-08-15",
    readingTime: "8 min read",
    tags: ["Technical SEO", "Indexing", "Crawlability", "AEO"],
    keywords: [
      "discovered currently not indexed",
      "discovered not indexed fix",
      "google not indexing my pages",
      "blog posts not indexed",
      "broken internal links seo",
      "orphan pages seo",
      "internal linking crawl paths",
      "site not showing up in google",
      "crawled currently not indexed vs discovered",
      "ai crawlers blocked",
    ],
  },
  {
    slug: "transactional-email-apis",
    title:
      "AI Engines Pick Resend for Sending App Email. Their Most-Cited Source Is a Vendor Blog.",
    description:
      "We asked ChatGPT, Claude, Gemini, Perplexity and Grok which email API to use for signup and password reset emails, 60 times. Resend was named in 92% of answers, ChatGPT was the exception, and the most cited source was one email vendor's blog.",
    date: "2026-09-28",
    dateModified: "2026-09-28",
    readingTime: "6 min read",
    tags: ["Teardown", "Data", "AI Search"],
    keywords: [
      "best email api",
      "transactional email service",
      "resend vs postmark",
      "email service for nextjs supabase",
      "lovable email provider",
      "ai search teardown",
      "what does chatgpt recommend",
    ],
  },
  {
    slug: "ai-app-stack-2026",
    title: "The AI-Recommended App Stack, 2026: Every Engine Says Next.js, Supabase, Vercel and Stripe",
    description:
      "We asked ChatGPT, Claude, Gemini, Perplexity and Grok what to build an app with, 75 times. 51 answers named the same four products. Here is the stack each engine would build you, layer by layer, and where they disagree.",
    date: "2026-10-02",
    dateModified: "2026-10-02",
    readingTime: "7 min read",
    tags: ["Teardown", "Data", "AI Search"],
    keywords: [
      "best tech stack 2026",
      "saas tech stack",
      "tech stack for solo founder",
      "nextjs supabase vercel stripe",
      "what stack does chatgpt recommend",
      "ai search teardown",
    ],
  },
  {
    slug: "ai-customer-support-agents",
    title: "Chatbase Rebranded to AI Agents. AI Search Still Calls It a Chatbot.",
    description:
      "We asked ChatGPT, Claude, Gemini, Perplexity and Grok which AI customer support platform to use, 75 times. Chatbase was named in 20 of 30 answers about chatbots and 8 of 45 about AI agents, where Intercom Fin led. ChatGPT never named it, and pointed to OpenAI's own tools instead.",
    date: "2026-10-16",
    dateModified: "2026-10-16",
    readingTime: "6 min read",
    tags: ["Teardown", "Data", "AI Search"],
    keywords: [
      "best ai customer support agent",
      "chatbase alternatives",
      "intercom fin alternatives",
      "ai customer service platform",
      "does chatgpt recommend chatbase",
      "ai search teardown",
    ],
  },
  {
    slug: "best-ai-customer-support-tools",
    title: "Which AI Customer Support Tool Do AI Engines Recommend? We Asked 5 Engines 75 Times",
    description:
      "We asked ChatGPT, Claude, Gemini, Perplexity and Grok which AI customer support tool to use, 75 times. Intercom Fin was named in 47 of 75 answers. Chatbot questions and agent questions had different winners, and ChatGPT answered chatbot questions with OpenAI's own tools.",
    date: "2026-10-17",
    readingTime: "7 min read",
    tags: ["Teardown", "Data", "AI Search"],
    keywords: [
      "best ai customer support tools",
      "best ai customer support agent",
      "best ai chatbot for website",
      "intercom fin alternatives",
      "ai customer service platform",
      "ai search teardown",
    ],
  },
];

export function getPostBySlug(slug: string): BlogPost | undefined {
  return posts.find((p) => p.slug === slug);
}

// Newest first for the index. Stable for equal dates (preserves array order).
export function getAllPosts(): BlogPost[] {
  return [...posts].sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
  );
}

// Curated related links per post. Unknown slugs are filtered out, so it is safe
// to reference posts before they exist — they simply won't render until added.
const RELATED: Record<string, string[]> = {
  "best-ai-customer-support-tools": [
    "ai-customer-support-agents",
    "transactional-email-apis",
    "which-sources-do-ai-engines-cite",
  ],
  "ai-customer-support-agents": [
    "best-ai-customer-support-tools",
    "transactional-email-apis",
    "which-sources-do-ai-engines-cite",
    "how-to-get-mentioned-in-chatgpt",
  ],
  "what-is-query-fan-out": [
    "which-sources-do-ai-engines-cite",
    "how-to-get-mentioned-in-chatgpt",
    "what-is-aeo",
  ],
  "state-of-ai-search-2026": [
    "which-sources-do-ai-engines-cite",
    "how-to-get-mentioned-in-chatgpt",
    "best-ai-search-visibility-tools",
  ],
  "which-sources-do-ai-engines-cite": [
    "what-is-query-fan-out",
    "state-of-ai-search-2026",
    "how-to-get-mentioned-in-chatgpt",
    "what-is-aeo",
  ],
  "what-is-aeo": [
    "what-is-query-fan-out",
    "state-of-ai-search-2026",
    "geo-vs-seo-vs-aeo",
    "how-to-get-mentioned-in-chatgpt",
  ],
  "geo-vs-seo-vs-aeo": [
    "what-is-aeo",
    "how-to-get-mentioned-in-chatgpt",
    "best-ai-search-visibility-tools",
  ],
  "how-to-get-mentioned-in-chatgpt": [
    "what-is-query-fan-out",
    "what-is-aeo",
    "geo-vs-seo-vs-aeo",
    "best-ai-search-visibility-tools",
  ],
  "best-ai-search-visibility-tools": [
    "what-is-aeo",
    "how-to-get-mentioned-in-chatgpt",
    "geo-vs-seo-vs-aeo",
  ],
  "ai-app-stack-2026": [
    "transactional-email-apis",
    "which-sources-do-ai-engines-cite",
    "state-of-ai-search-2026",
  ],
  "transactional-email-apis": [
    "ai-app-stack-2026",
    "which-sources-do-ai-engines-cite",
    "how-to-get-mentioned-in-chatgpt",
  ],
  "discovered-currently-not-indexed": [
    "how-to-get-mentioned-in-chatgpt",
    "which-sources-do-ai-engines-cite",
    "what-is-aeo",
  ],
};

export function getRelatedPosts(slug: string): BlogPost[] {
  return (RELATED[slug] || [])
    .map((s) => posts.find((p) => p.slug === s))
    .filter((p): p is BlogPost => Boolean(p));
}
