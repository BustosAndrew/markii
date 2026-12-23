import { describe, expect, it } from "vitest";
import { endsAtAfterRefund, grantsIn, type MembershipGrant } from "./membership-grants";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const iso = (n: number) => day(n).toISOString();

/** Bought to run from day `from` to day `to`. */
const grant = (from: number, to: number | null, over: Partial<MembershipGrant> = {}): MembershipGrant => ({
  tierId: 1,
  tierName: "Gold",
  orderLineId: 10,
  quantity: 1,
  startsAt: iso(from),
  endsAt: to === null ? null : iso(to),
  previous: null,
  ...over,
});
const refund = (g: MembershipGrant, endsAt: Date | null, units = 1, unitsBefore = 0, now = NOW) =>
  endsAtAfterRefund({ endsAt, grant: g, units, unitsBefore, now });

describe("what a refund leaves of a membership", () => {
  it("takes back an extension and keeps the time bought before it", () => {
    expect(refund(grant(365, 395), day(395))).toEqual(day(365));
  });

  it("ends one bought today, or partly used", () => {
    expect(refund(grant(0, 30), day(30))).toEqual(NOW);
    expect(refund(grant(-10, 20), day(20))).toEqual(NOW);
  });

  it("does not take used days out of time that came from elsewhere", () => {
    // Used up entirely; the 40 days left are a later renewal's.
    expect(refund(grant(-60, -30), day(40))).toEqual(day(40));
    // 20 of 30 days unused, and a renewal of 30 stacked on top.
    expect(refund(grant(-10, 20), day(50))).toEqual(day(30));
  });

  it("takes one unit's time when one of two is refunded, then the rest", () => {
    const two = grant(0, 60, { quantity: 2 });
    expect(refund(two, day(60))).toEqual(day(30));
    expect(refund(two, day(30), 1, 1)).toEqual(NOW);
    // Ten days on: the second unit has 20 days left, not 30 and not 50.
    expect(refund(two, day(90), 1, 1, day(10))).toEqual(day(70));
  });

  it("gives a permanent membership back its old expiry", () => {
    const previous = { endsAt: iso(90), orderId: 7, source: "purchase" as const };
    expect(refund(grant(90, null, { previous }), null)).toEqual(day(90));
    expect(refund(grant(0, null), null)).toEqual(NOW);
  });

  it("keeps it permanent while something still paid for makes it so", () => {
    expect(refund(grant(0, null, { quantity: 2 }), null)).toBeNull();
    expect(refund(grant(0, 30), null)).toBeNull();
    const previous = { endsAt: null, orderId: 7, source: "manual" as const };
    expect(refund(grant(0, null, { previous }), null)).toBeNull();
  });
});

describe("reading grants off the timeline", () => {
  it("returns recorded grants, and nothing for entries from before they were recorded", () => {
    expect(grantsIn({ tiers: [grant(0, 30)] })).toEqual([grant(0, 30)]);
    expect(grantsIn({ tiers: [{ tierId: 1, tierName: "Gold", endsAt: iso(30) }] })).toEqual([]);
    expect(grantsIn({ downloads: 1 })).toEqual([]);
    expect(grantsIn(null)).toEqual([]);
  });
});
