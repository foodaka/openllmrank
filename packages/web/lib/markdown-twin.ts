// Markdown copies of blog posts, served at /blog/<slug>.md.
//
// AI crawlers and agent fetchers read Markdown more reliably than a styled
// page, and an AEO product should practise what it measures. The post pages
// are hand-written TSX, so there is no Markdown source to serve: the twin is
// the rendered <article> converted on request. One source of truth means the
// twin cannot drift from the page.
//
// The twin is noindex with a canonical Link header pointing at the HTML page,
// so it never competes with the page in Google.

import { NodeHtmlMarkdown } from "node-html-markdown";
import type { BlogPost } from "./blog";

export const SITE_URL = "https://openllmrank.io";

export function markdownTwinPath(slug: string): string {
  return `/blog/${slug}.md`;
}

const nhm = new NodeHtmlMarkdown({ bulletMarker: "-", maxConsecutiveNewlines: 2 });

/** Pull the first <article>…</article> out of a page, minus scripts, styles and SVG. */
export function extractArticle(html: string): string | null {
  const match = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (!match) return null;
  return match[1]!
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, "")
    // CSS lays adjacent inline elements out as separate lines ("Next.js" over
    // "13/15" in a teardown cell, related-post links in a grid). Without a gap
    // they fuse into "Next.js13/15" once styling is gone.
    .replace(/(<\/(?:span|a|strong|em|b|i|small|code)>)(?=<[a-z])/gi, "$1 ")
    // Same for a sub-label span set on its own line under text ("Next.js"
    // then <span class="td-sub">13/15</span>).
    .replace(/([^\s>])(<span class="td-sub")/g, "$1 $2");
}

/** Make root-relative links absolute so the Markdown works out of context. */
function absolutizeLinks(md: string): string {
  return md.replace(/\]\((\/[^)\s]*)\)/g, (_m, path: string) => `](${SITE_URL}${path})`);
}

function yamlString(s: string): string {
  return JSON.stringify(s);
}

/** Convert a rendered post page to its Markdown twin, with front matter from the registry. */
export function postHtmlToMarkdown(html: string, post: BlogPost): string | null {
  const article = extractArticle(html);
  if (article === null) return null;
  const body = absolutizeLinks(nhm.translate(article)).trim();
  const front = [
    "---",
    `title: ${yamlString(post.title)}`,
    `description: ${yamlString(post.description)}`,
    `url: ${SITE_URL}/blog/${post.slug}`,
    `published: ${post.date}`,
    `modified: ${post.dateModified ?? post.date}`,
    "---",
  ].join("\n");
  return `${front}\n\n${body}\n`;
}
