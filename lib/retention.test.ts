import { describe, expect, it } from "vitest";
import { planCatalog } from "./plans";
import {
  cartDaysKept,
  DEFAULT_CART_DAYS,
  MAX_CART_DAYS,
  MIN_CART_DAYS,
  pageViewsCountedFrom,
  pageViewsKeptFrom,
  PAYMENT_RECOVERY_DAYS,
  stripeContentKeptFrom,
} from "./retention";

describe("how long records are kept", () => {
  it.each([
    ["2026-12-25T02:00:00.000Z", "2025-11-25T02:00:00.000Z"],
    ["2027-01-10T02:00:00.000Z", "2025-12-10T02:00:00.000Z"],
    /** Months of different lengths, and a leap year. */
    ["2027-03-31T02:00:00.000Z", "2026-02-28T02:00:00.000Z"],
    ["2029-03-31T02:00:00.000Z", "2028-02-29T02:00:00.000Z"],
  ])("page views on %s go back to %s", (now, from) => {
    expect(pageViewsKeptFrom(new Date(now)).toISOString()).toBe(from);
  });

  it("a count starts at the date asked for, but never before what is kept", () => {
    const now = new Date("2026-12-25T02:00:00Z");
    const recent = new Date("2026-12-01T00:00:00Z");
    expect(pageViewsCountedFrom(recent, now)).toBe(recent);
    expect(pageViewsCountedFrom(new Date("2020-01-01"), now)).toEqual(pageViewsKeptFrom(now));
    expect(pageViewsCountedFrom(undefined, now)).toEqual(pageViewsKeptFrom(now));
  });

  it("abandoned carts go when the merchant says, or sooner if their plan allows less", () => {
    expect(cartDaysKept(30, 90)).toBe(30);
    expect(cartDaysKept(365, 90)).toBe(90);
  });

  it("a bigger plan keeps abandoned carts longer, and every plan allows the default", () => {
    const limits = planCatalog().map((p) => p.abandonedCartMaxDays);
    expect(limits).toEqual([...new Set(limits)].sort((a, b) => a - b));
    expect(limits[0]).toBeGreaterThanOrEqual(DEFAULT_CART_DAYS);
    expect(limits.at(-1)).toBeLessThan(MAX_CART_DAYS);
    // Its checkouts go with a cart, and until then Stripe is still asked whether they were paid.
    expect(MIN_CART_DAYS).toBeGreaterThanOrEqual(PAYMENT_RECOVERY_DAYS);
  });

  it("Stripe's contents go back 90 days", () => {
    expect(stripeContentKeptFrom(new Date("2026-12-25T02:00:00Z")).toISOString()).toBe("2026-09-26T02:00:00.000Z");
  });
});
