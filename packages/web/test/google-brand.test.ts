import { describe, expect, test } from "bun:test";
import { brandNameFromWord, FREE_GOOGLE_BRANDS } from "../lib/brand-writes";

describe("Google-only brand", () => {
  test("a starting name from the site's brand word", () => {
    expect(brandNameFromWord("acme")).toBe("Acme");
    expect(brandNameFromWord("acme-labs")).toBe("Acme Labs");
    expect(brandNameFromWord("")).toBe("");
  });
  test("the free plan has a cap", () => {
    expect(FREE_GOOGLE_BRANDS).toBeGreaterThan(0);
  });
});
