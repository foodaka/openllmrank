"use client";

import { usePathname } from "next/navigation";

// Points readers and agents at a post's Markdown twin (/blog/<slug>.md).
// Lives in the blog layout, not each post's `alternates`, because a page's
// `alternates` replaces the layout's wholesale and every post sets its own
// canonical there. React 19 hoists the <link> into <head>, server-rendered,
// so crawlers that run no script still see it.

function postSlug(pathname: string | null, slugs: string[]): string | null {
  const m = pathname?.match(/^\/blog\/([a-z0-9-]+)\/?$/);
  return m && slugs.includes(m[1]!) ? m[1]! : null;
}

export function MarkdownAlternateLink({ slugs }: { slugs: string[] }) {
  const slug = postSlug(usePathname(), slugs);
  if (!slug) return null;
  return <link rel="alternate" type="text/markdown" href={`/blog/${slug}.md`} />;
}

export function MarkdownFooterLink({ slugs }: { slugs: string[] }) {
  const slug = postSlug(usePathname(), slugs);
  if (!slug) return null;
  return (
    <>
      {" "}
      &middot; <a href={`/blog/${slug}.md`}>This post as Markdown</a>
    </>
  );
}
