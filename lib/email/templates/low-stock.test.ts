import { describe, expect, it } from "vitest";
import { lowStock, type LowStockContext, type LowStockItem } from "./low-stock";

const item = (name: string, left: number, oversells = false): LowStockItem => ({ name, left, oversells });
const ctx = (over: Partial<LowStockContext> = {}): LowStockContext => ({
  storeName: "Acme Supply",
  soldOut: [item("Mug <b>Blue</b>", 0)],
  low: [item("Tea towel", 3)],
  url: "https://markii.shop/dashboard/catalog?siteId=7",
  settingsUrl: "https://markii.shop/dashboard/websites/acme",
  ...over,
});

describe("the low stock email", () => {
  it("says what is gone and what is nearly gone, in both parts, and how to switch it off", () => {
    const mail = lowStock(ctx());
    expect(mail.subject).toBe("Out of stock or running low on Acme Supply: Mug <b>Blue</b> and 1 more");
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain("Tea towel: 3 left");
      expect(part).toContain("https://markii.shop/dashboard/catalog?siteId=7");
      expect(part).toContain("https://markii.shop/dashboard/websites/acme");
    }
    expect(mail.html).not.toContain("<b>Blue</b>");
  });

  it("names only the kind it has", () => {
    expect(lowStock(ctx({ soldOut: [] })).subject).toBe("Running low on Acme Supply: Tea towel");
    expect(lowStock(ctx({ soldOut: [] })).text).not.toContain("Out of stock");
    expect(lowStock(ctx({ low: [] })).text).not.toContain("Running low");
  });

  it("never says an item that oversells has stopped selling", () => {
    expect(lowStock(ctx({ soldOut: [item("Poster", -4, true)] })).text).toContain("Poster: still for sale");
  });

  it("stays readable when a whole catalogue runs out, and says how many it left out", () => {
    const { text } = lowStock(ctx({ soldOut: Array.from({ length: 200 }, (_, i) => item(`Item ${i}`, 0)), low: [] }));
    expect(text).toContain("Item 29");
    expect(text).not.toContain("Item 30");
    expect(text).toContain("and 170 more");
  });

  it("keeps names from breaking the subject line", () => {
    const mail = lowStock(ctx({ storeName: "Acme\nBcc: x@example.com", soldOut: [item("A\r\nB", 0)] }));
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
});
