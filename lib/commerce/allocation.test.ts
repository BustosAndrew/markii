import { describe, expect, it } from "vitest";
import { allocate, ownOrAllocated, shareOfUnits, spreadDiscounts } from "./allocation";

/**
 * Allocation (§18.7) — pure, no database.
 *
 * The property under test throughout is **conservation**: an allocation that
 * loses or invents a minor unit is a refund that returns the wrong money.
 */

describe("allocate", () => {
  it("splits in proportion when the division is exact", () => {
    expect(allocate(300, [1000, 2000])).toEqual([100, 200]);
  });

  it("loses nothing to rounding", () => {
    const shares = allocate(100, [333, 333, 334]);
    expect(shares.reduce((s, n) => s + n, 0)).toBe(100);
  });

  it("gives the remainder to the largest fractional share, not the first line", () => {
    // Exact thirds of 10 are 3.33 each: two lines get 3, one gets 4.
    const shares = allocate(10, [100, 100, 100]);
    expect(shares.reduce((s, n) => s + n, 0)).toBe(10);
    expect(shares.filter((n) => n === 4)).toHaveLength(1);
  });

  it("is deterministic — the same inputs always split the same way", () => {
    const a = allocate(97, [17, 41, 41, 3]);
    const b = allocate(97, [17, 41, 41, 3]);
    expect(a).toEqual(b);
  });

  it("conserves the total across a wide range of awkward splits", () => {
    for (let amount = 0; amount <= 200; amount++) {
      for (const weights of [[1, 2, 3], [7, 7, 7], [1, 0, 99], [5], [1, 1, 1, 1, 1, 1, 1]]) {
        expect(allocate(amount, weights).reduce((s, n) => s + n, 0)).toBe(amount);
      }
    }
  });

  it("never allocates to a zero weight when other lines carry the total", () => {
    expect(allocate(100, [0, 100])).toEqual([0, 100]);
  });

  it("spreads evenly rather than dropping money when every weight is zero", () => {
    // A fully discounted order still has to account for tax on shipping. Zeroing
    // it here would leave an order whose lines do not sum to its own totals.
    const shares = allocate(7, [0, 0, 0]);
    expect(shares.reduce((s, n) => s + n, 0)).toBe(7);
    expect(shares).toEqual([3, 2, 2]);
  });

  it("returns zeros for a zero amount", () => {
    expect(allocate(0, [10, 20])).toEqual([0, 0]);
  });

  it("refuses a negative amount rather than inventing a sign convention", () => {
    expect(() => allocate(-1, [10])).toThrow();
  });

  it("refuses to split a non-zero amount across no lines", () => {
    expect(() => allocate(5, [])).toThrow();
    expect(allocate(0, [])).toEqual([]);
  });
});

describe("shareOfUnits", () => {
  it("returns the whole amount when every unit is taken at once", () => {
    expect(shareOfUnits(1000, 0, 3, 3)).toBe(1000);
  });

  it("returns nothing for a line with no quantity", () => {
    expect(shareOfUnits(1000, 0, 1, 0)).toBe(0);
  });

  it("returns exactly the line total when refunded in pieces", () => {
    // 10 across 3 units: naive independent rounding pays 3+3+3=9 and strands a
    // penny. The cumulative form gives the last refund the residue.
    const first = shareOfUnits(10, 0, 1, 3);
    const second = shareOfUnits(10, 1, 1, 3);
    const third = shareOfUnits(10, 2, 1, 3);
    expect(first + second + third).toBe(10);
  });

  it("conserves the line total for every split of every awkward amount", () => {
    for (let amount = 0; amount <= 100; amount++) {
      for (const qty of [1, 2, 3, 7, 12]) {
        let already = 0;
        let paid = 0;
        while (already < qty) {
          const take = Math.min(qty - already, 1 + (already % 3));
          paid += shareOfUnits(amount, already, take, qty);
          already += take;
        }
        expect(paid).toBe(amount);
      }
    }
  });

  it("never returns more than the line holds when asked for surplus units", () => {
    expect(shareOfUnits(500, 2, 5, 3)).toBe(shareOfUnits(500, 2, 1, 3));
  });
});

describe("spreadDiscounts", () => {
  const all = [true, true];

  it("takes a discount on one product off that product alone", () => {
    // Half off a $100 shirt, beside $100 boots at full price.
    expect(spreadDiscounts([{ amountMinor: 5000, applies: [true, false] }], [10000, 10000])).toEqual([5000, 0]);
  });

  it("spreads a whole-order discount by price, as `allocate` does", () => {
    expect(spreadDiscounts([{ amountMinor: 1001, applies: [true, true, true] }], [333, 5000, 2667])).toEqual(
      allocate(1001, [333, 5000, 2667]),
    );
  });

  it("never takes a line below zero when discounts stack, whichever came first", () => {
    const free = { amountMinor: 1000, applies: [true, false] };
    const order = { amountMinor: 800, applies: all };
    // The first line is already free, so all of the order discount is on the second.
    expect(spreadDiscounts([free, order], [1000, 3000])).toEqual([1000, 800]);
    expect(spreadDiscounts([order, free], [1000, 3000])).toEqual([1000, 800]);
  });

  it("stops at the order's own total", () => {
    expect(spreadDiscounts([{ amountMinor: 900, applies: all }, { amountMinor: 900, applies: all }], [500, 700])).toEqual([500, 700]);
  });

  it("conserves every minor unit, whatever stacks", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 500; run++) {
      const totals = Array.from({ length: 1 + next(5) }, () => next(4000));
      const discounts = Array.from({ length: next(4) }, () => {
        const applies = totals.map(() => next(2) === 0);
        const base = totals.reduce((n, t, i) => n + (applies[i] ? t : 0), 0);
        return { amountMinor: base === 0 ? 0 : next(base + 1), applies };
      });
      const shares = spreadDiscounts(discounts, totals);
      const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
      expect(sum(shares)).toBe(Math.min(sum(discounts.map((d) => d.amountMinor)), sum(totals)));
      expect(shares.every((x, i) => Number.isInteger(x) && x >= 0 && x <= totals[i])).toBe(true);
    }
  });

  it("is empty for an empty cart", () => {
    expect(spreadDiscounts([], [])).toEqual([]);
  });
});

describe("ownOrAllocated", () => {
  it("uses the amounts frozen on the lines", () => {
    expect(ownOrAllocated(500, [500, 0], [1000, 1000])).toEqual([500, 0]);
  });

  it("falls back to the split by price for a snapshot without them, or one that does not add up", () => {
    expect(ownOrAllocated(500, [undefined, undefined], [1000, 1000])).toEqual([250, 250]);
    expect(ownOrAllocated(500, [500, undefined], [1000, 1000])).toEqual([250, 250]);
    expect(ownOrAllocated(500, [400, 0], [1000, 1000])).toEqual([250, 250]);
  });
});

/** Two rupiah amounts multiplied are past what a number holds exactly (D137). */
it("shares out the largest amounts without losing a unit", () => {
  const max = 2_147_483_647;
  expect(allocate(max, [max - 1, 1])).toEqual([max - 1, 1]);
  expect(allocate(max, [max, max, max])).toEqual([715_827_883, 715_827_882, 715_827_882]);
});

/** Stripe refuses to charge or refund a fraction of a króna (D136), so no share may be one. */
describe("amounts in steps", () => {
  it("shares out whole steps, and still loses nothing", () => {
    const shares = allocate(1000, [100, 100, 100], 100);
    expect(shares).toEqual([400, 300, 300]);
    for (const [amount, weights] of [[12_300, [7, 11, 13]], [500, [0, 0]], [100, [5, 5, 5]]] as const) {
      const split = allocate(amount, [...weights], 100);
      expect(split.reduce((s, n) => s + n, 0)).toBe(amount);
      expect(split.every((n) => n % 100 === 0)).toBe(true);
    }
  });

  it("splits to the unit an amount that is not a whole step, rather than drop some", () => {
    expect(allocate(150, [1, 1], 100)).toEqual([75, 75]);
  });

  it("refunds a line one unit at a time in whole steps that add up to it", () => {
    const parts = [0, 1, 2].map((already) => shareOfUnits(1000, already, 1, 3, 100));
    expect(parts.every((n) => n % 100 === 0)).toBe(true);
    expect(parts.reduce((s, n) => s + n, 0)).toBe(1000);
    expect(shareOfUnits(1050, 0, 3, 3, 100)).toBe(1050);
  });

  it("keeps a discount on each line whole", () => {
    const shares = spreadDiscounts([{ amountMinor: 1000, applies: [true, true, true] }], [30_000, 30_000, 30_000], 100);
    expect(shares).toEqual([400, 300, 300]);
  });
});
