// What crawlers and AI agents are told exists must exist. Nothing else in the
// app fails when the sitemap or llms.txt starts pointing at a renamed route, so
// these walk every URL they publish and resolve it against the filesystem.
// No server, no network.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";
import sitemap from "../app/sitemap";
import { getAllPosts, getPostBySlug } from "../lib/blog";
import { INDEXNOW_KEY, INDEXNOW_KEY_PATH } from "../lib/indexnow";
import { renderLlmsTxt } from "../app/llms.txt/route";
import { competitors } from "../lib/compare";
import { extractArticle, postHtmlToMarkdown, SITE_URL } from "../lib/markdown-twin";

const WEB = join(import.meta.dir, "..");

/** Does a site path resolve to a page, a route handler, a public file, or a post's Markdown twin? */
function resolves(path: string): boolean {
  const clean = path.replace(/\/$/, "") || "/";
  const md = clean.match(/^\/blog\/([a-z0-9-]+)\.md$/);
  if (md) return Boolean(getPostBySlug(md[1]!));
  const vs = clean.match(/^\/vs\/([a-z0-9-]+)$/);
  if (vs) return competitors.some((c) => c.slug === vs[1]);
  if (existsSync(join(WEB, "public", clean))) return true;
  const dir = join(WEB, "app", clean === "/" ? "" : clean);
  return existsSync(join(dir, "page.tsx")) || existsSync(join(dir, "route.ts"));
}

function sitePaths(urls: string[]): string[] {
  return urls.filter((u) => u.startsWith(SITE_URL)).map((u) => u.slice(SITE_URL.length) || "/");
}

describe("sitemap", () => {
  test("every URL it publishes resolves to a page", () => {
    const paths = sitePaths(sitemap().map((e) => e.url));
    expect(paths.length).toBeGreaterThan(5);
    const broken = paths.filter((p) => !resolves(p));
    expect(broken).toEqual([]);
  });

  test("lists every blog post", () => {
    const urls = new Set(sitemap().map((e) => e.url));
    const missing = getAllPosts().filter((p) => !urls.has(`${SITE_URL}/blog/${p.slug}`));
    expect(missing.map((p) => p.slug)).toEqual([]);
  });
});

describe("llms.txt", () => {
  const text = renderLlmsTxt();
  const links = [...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]!);

  test("every openllmrank.io link resolves", () => {
    const paths = sitePaths(links);
    expect(paths.length).toBeGreaterThan(5);
    const broken = paths.filter((p) => !resolves(p));
    expect(broken).toEqual([]);
  });

  test("lists every blog post as its Markdown twin", () => {
    for (const post of getAllPosts()) {
      expect(links).toContain(`${SITE_URL}/blog/${post.slug}.md`);
    }
  });

  test("no static copy shadows the generated route", () => {
    expect(existsSync(join(WEB, "public", "llms.txt"))).toBe(false);
  });
});

describe("markdown twins", () => {
  test("next.config rewrites /blog/<slug>.md to the twin handler", async () => {
    // A variable path: the root tsconfig has no allowJs, so a static import of
    // the .mjs config fails the root typecheck.
    const configPath = "../next.config.mjs";
    const nextConfig = (await import(configPath)).default as NextConfig;
    const rewrites = await nextConfig.rewrites!();
    const list = Array.isArray(rewrites) ? rewrites : rewrites.beforeFiles ?? [];
    expect(list).toContainEqual({ source: "/blog/:slug.md", destination: "/api/blog-md/:slug" });
  });

  test("every post page renders an <article> for the twin to convert", () => {
    for (const post of getAllPosts()) {
      const src = readFileSync(join(WEB, "app", "blog", post.slug, "page.tsx"), "utf8");
      expect(src).toContain("<article");
    }
  });

  test("converts the article, drops scripts, and makes links absolute", () => {
    const post = getAllPosts()[0]!;
    const html = `<html><body><nav>skip me</nav><article class="post">
      <script type="application/ld+json">{"@type":"FAQPage"}</script>
      <h1>Title here</h1><p>See <a href="/blog/what-is-aeo">AEO</a>.</p>
      <table><thead><tr><th>Engine</th><th>Rate</th></tr></thead><tbody><tr><td>ChatGPT</td><td>40%</td></tr></tbody></table>
    </article><footer>skip me too</footer></body></html>`;
    const md = postHtmlToMarkdown(html, post)!;

    expect(md.startsWith("---\n")).toBe(true);
    expect(md).toContain(`url: ${SITE_URL}/blog/${post.slug}`);
    expect(md).toContain("# Title here");
    expect(md).toContain(`[AEO](${SITE_URL}/blog/what-is-aeo)`);
    expect(md).toMatch(/\| ChatGPT \| 40% +\|/);
    expect(md).not.toContain("FAQPage");
    expect(md).not.toContain("skip me");
  });

  test("a page without an <article> yields null, not an empty twin", () => {
    expect(extractArticle("<main><p>no article</p></main>")).toBeNull();
  });
});

describe("IndexNow", () => {
  test("the key file is served from the site root with the key as its body", () => {
    const file = join(WEB, "public", INDEXNOW_KEY_PATH);
    expect(readFileSync(file, "utf8").trim()).toBe(INDEXNOW_KEY);
  });
});
