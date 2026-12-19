import type { NextRequest } from "next/server";
import { getPostBySlug } from "../../../../lib/blog";
import { postHtmlToMarkdown, SITE_URL } from "../../../../lib/markdown-twin";

// Serves /blog/<slug>.md (next.config.mjs rewrites it here). Fetches the
// rendered post from this same deployment and converts its <article> to
// Markdown, so the twin is always the page. Unknown slugs 404 before any fetch.

const HEADERS_BASE = {
  "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  // The HTML page is the one to index; the twin is for agents and readers.
  "X-Robots-Tag": "noindex",
};

function notFound(): Response {
  return new Response("Not found\n", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const post = getPostBySlug(slug);
  if (!post) return notFound();

  const pageUrl = new URL(`/blog/${post.slug}`, request.nextUrl.origin);
  const page = await fetch(pageUrl, { next: { revalidate: 3600 } });
  if (!page.ok) {
    return new Response("Upstream page unavailable\n", { status: 502 });
  }

  const markdown = postHtmlToMarkdown(await page.text(), post);
  if (markdown === null) {
    return new Response("Post has no <article>\n", { status: 502 });
  }

  return new Response(markdown, {
    headers: {
      ...HEADERS_BASE,
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${SITE_URL}/blog/${post.slug}>; rel="canonical"`,
    },
  });
}
