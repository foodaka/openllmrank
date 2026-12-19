// Submit every sitemap URL to IndexNow.
//
//   bun run indexnow            # submit
//   bun run indexnow --dry-run  # print the payload, send nothing
//
// Run it after a deploy that adds or changes public pages (a new post, a
// teardown refresh). The key file must already be live on openllmrank.io, so
// run it after the deploy, not before.

import sitemap from "../app/sitemap";
import { INDEXNOW_KEY, INDEXNOW_KEY_PATH } from "../lib/indexnow";
import { SITE_URL } from "../lib/markdown-twin";

const dryRun = process.argv.includes("--dry-run");
const host = new URL(SITE_URL).host;
const urlList = sitemap().map((e) => e.url);

const payload = {
  host,
  key: INDEXNOW_KEY,
  keyLocation: `${SITE_URL}${INDEXNOW_KEY_PATH}`,
  urlList,
};

if (dryRun) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(0);
}

const keyCheck = await fetch(payload.keyLocation);
const served = keyCheck.ok ? (await keyCheck.text()).trim() : "";
if (served !== INDEXNOW_KEY) {
  console.error(`Key file not live at ${payload.keyLocation} (HTTP ${keyCheck.status}). Deploy first.`);
  process.exit(1);
}

const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify(payload),
});
// 200 = accepted, 202 = accepted, key validation pending.
console.log(`IndexNow: HTTP ${res.status} for ${urlList.length} URLs`);
if (!res.ok) {
  console.error(await res.text());
  process.exit(1);
}
