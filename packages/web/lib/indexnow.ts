// IndexNow (https://www.indexnow.org): push changed URLs to Bing, Yandex and
// the other participating engines instead of waiting for a crawl. Bing's index
// feeds ChatGPT search and Copilot, so this is an AEO lever as much as an SEO
// one. Google does not take IndexNow; resubmit in Search Console for that.
//
// The key is not a secret: the protocol only checks that it is served from the
// submitted host, at public/<key>.txt. scripts/indexnow-submit.ts sends the URLs.

export const INDEXNOW_KEY = "105e45fcf236cf1c7a33897bf72a71a8";
export const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`;
