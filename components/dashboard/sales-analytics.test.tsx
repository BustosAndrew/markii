import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { SalesFunnel, StoreSearches } from "@/lib/api/analytics";
import { SalesAnalytics } from "./sales-analytics";

afterEach(cleanup);

const funnel = (over: Partial<SalesFunnel> = {}): SalesFunnel => ({
  from: "2026-12-01T00:00:00.000Z", to: "2026-12-28T00:00:00.000Z", countedFrom: null,
  stages: { views: 1000, carts: 50, checkouts: 20, orders: 10 }, previous: null, sources: [], products: [], testOrderCount: 0, ...over,
});
const searches = (over: Partial<StoreSearches> = {}): StoreSearches => ({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-28T00:00:00.000Z", total: 0, top: [], nothing: [], ...over });
const show = (f: SalesFunnel, s = searches()) =>
  render(<SalesAnalytics funnel={{ data: f, error: null }} searches={{ data: s, error: null }} query={{ siteId: 3 }} />).container.textContent!;

it("says it has not measured, and shows no zeros, before anything was counted", () => {
  const text = show(funnel({ stages: null }), searches({ total: null }));
  expect(text).toContain("Not measured yet. Counting starts with the first cart");
  expect(text).toContain("Not measured yet. Counting starts with the first search");
  expect(text).not.toMatch(/\b0\b/);
});

it("gives each step as a share of the one before, and no share that makes no sense", () => {
  const text = show(funnel());
  expect(text).toContain("5% of product views");
  expect(text).toContain("40% of carts");
  expect(text).toContain("50% of checkouts");
  cleanup();
  // More orders than checkouts: they were started before the period.
  expect(show(funnel({ stages: { views: 0, carts: 2, checkouts: 1, orders: 3 } }))).not.toMatch(/% of (product views|checkouts)/);
});

it("says so when counting began part way through the period", () => {
  expect(show(funnel({ countedFrom: "2026-12-20T00:00:00.000Z" }))).toContain("Markii began counting carts on the first of those days");
});

it("keeps currencies apart, and says a sale with no known source is not known", () => {
  const sale = (currency: string, netMinor: number) => ({ currency, orderCount: 1, grossMinor: netMinor, refundedMinor: 0, netMinor });
  show(
    funnel({
      sources: [{ source: null, name: "Not known", kind: null, visits: null, carts: 4, checkouts: 2, orders: 2, sales: [sale("USD", 1999), sale("JPY", 1500)] }],
    }),
  );
  const row = screen.getByRole("row", { name: /Not known/ });
  expect(row.textContent).toContain("$19.99 · ¥1,500");
  expect(row.textContent).toContain("—");
  expect(screen.getByRole("link", { name: "Export CSV" }).getAttribute("href")).toBe("/api/analytics/export?what=sources&siteId=3");
});
