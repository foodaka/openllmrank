import { afterAll, describe, expect, test } from "bun:test";
import { fetchSitePages } from "../src/site-pages";

let slow = false;
const server = Bun.serve({
  port: 0,
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const base = url.origin;
    if (slow) await Bun.sleep(1_000);
    if (url.pathname === "/robots.txt") {
      return new Response(`User-agent: *\nAllow: /\nSitemap: ${base}/pages.xml\n`);
    }
    if (url.pathname === "/pages.xml") {
      return new Response(
        `<?xml version="1.0"?><urlset><url><loc>${base}/resources/pacer-alternative</loc></url><url><loc>https://elsewhere.example/x</loc></url></urlset>`,
        { headers: { "content-type": "application/xml" } },
      );
    }
    return new Response("404", { status: 404 });
  },
});
afterAll(() => server.stop(true));
const site = `http://127.0.0.1:${server.port}`;

describe("fetchSitePages", () => {
  test("reads the sitemap robots.txt declares and keeps only this site's pages", async () => {
    const pages = await fetchSitePages(site, { fetch: { allowPrivate: true } });
    expect(pages).toEqual([`${site}/resources/pacer-alternative`]);
  });

  test("gives up quietly at the deadline", async () => {
    slow = true;
    const started = Date.now();
    const pages = await fetchSitePages(site, { totalTimeoutMs: 200, fetch: { allowPrivate: true } });
    slow = false;
    expect(pages).toEqual([]);
    expect(Date.now() - started).toBeLessThan(900);
  });

  test("a bad address is no pages, not an error", async () => {
    expect(await fetchSitePages("not a url at all ::")).toEqual([]);
  });
});
