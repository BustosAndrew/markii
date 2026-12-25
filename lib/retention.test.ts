import { describe, expect, it } from "vitest";
import { pageViewsCountedFrom, pageViewsKeptFrom, stripeContentKeptFrom } from "./retention";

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

  it("Stripe's contents go back 90 days", () => {
    expect(stripeContentKeptFrom(new Date("2026-12-25T02:00:00Z")).toISOString()).toBe("2026-09-26T02:00:00.000Z");
  });
});
