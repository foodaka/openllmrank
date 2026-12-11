import { describe, expect, test } from "bun:test";
import { stripChatMarkers } from "../lib/chat-markers";

describe("stripChatMarkers", () => {
  test("removes report citations and internal labels, keeps other brackets", () => {
    expect(stripChatMarkers("link to it from your most-visited pages [Q7]. Losing to competitors [Q3].")).toBe("link to it from your most-visited pages. Losing to competitors.");
    expect(stripChatMarkers("the two pages above [GOOGLE DATA]. questions [Q5/Q8]. lift [Q3/openai], [Q1, Q2].")).toBe("the two pages above. questions. lift,.");
    expect(stripChatMarkers("Keep [this] and [Quote] and [link](https://x.test).")).toBe("Keep [this] and [Quote] and [link](https://x.test).");
    expect(stripChatMarkers("A figure **[Q3]** here, and **bold** stays.")).toBe("A figure here, and **bold** stays.");
  });

  test("a long run of spaces doesn't slow it down", () => {
    const start = performance.now();
    stripChatMarkers(" ".repeat(300_000) + "x");
    expect(performance.now() - start).toBeLessThan(500);
  });
});
