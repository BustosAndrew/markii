import { describe, expect, it } from "vitest";
import { searchTerm } from "./search-terms";

describe("what is kept of a search", () => {
  it("counts the same words as one search", () => {
    expect(searchTerm("  Vegan   Hiking BOOTS ")).toBe("vegan hiking boots");
    expect(searchTerm("size 10.5 boots")).toBe("size 10.5 boots");
  });
  it("keeps nothing that looks like contact, card or order details", () => {
    for (const q of ["ann@example.com", "+1 (555) 010-7788", "4242 4242 4242 4242", "https://a.example", "x".repeat(81), " "]) {
      expect(searchTerm(q), q).toBeNull();
    }
  });
});
