/**
 * The report page turns [Q3] and [Q3/openai] into links to that question's
 * answers. A page with no such rows to link to removes the markers (and any
 * internal data label the model echoes) instead of showing them raw.
 */
export function stripChatMarkers(text: string): string {
  return text
    .replace(/[ \t]{0,2}\[(?:Q\d{1,3}(?:\/[A-Za-z0-9_-]{1,40})*(?:\s?,\s?Q\d{1,3}(?:\/[A-Za-z0-9_-]{1,40})*)*|GOOGLE DATA|REPORT DATA)\]/g, "")
    // A marker that was the only bold text leaves an empty pair behind.
    .replace(/[ \t]?\*\*\*\*/g, "");
}
