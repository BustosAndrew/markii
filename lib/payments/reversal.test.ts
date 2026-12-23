import { describe, expect, it } from "vitest";
import { reversalDue } from "./reversal";

describe("reversalDue", () => {
  it("takes the whole sale back when the whole payment went back, and no tax or shipping", () => {
    expect(reversalDue({ netMinor: 10_000, paidMinor: 11_300, returnedMinor: 11_300 })).toBe(10_000);
  });

  it("takes a share for a partial dispute", () => {
    expect(reversalDue({ netMinor: 10_000, paidMinor: 11_000, returnedMinor: 5_500 })).toBe(5_000);
  });

  it("never takes back more than was sold, though a dispute can exceed the charge", () => {
    expect(reversalDue({ netMinor: 10_000, paidMinor: 10_000, returnedMinor: 10_250 })).toBe(10_000);
  });

  it("takes nothing when nothing was left, or nothing went back", () => {
    expect(reversalDue({ netMinor: 0, paidMinor: 500, returnedMinor: 500 })).toBe(0);
    expect(reversalDue({ netMinor: 10_000, paidMinor: 0, returnedMinor: 500 })).toBe(0);
    expect(reversalDue({ netMinor: 10_000, paidMinor: 10_000, returnedMinor: 0 })).toBe(0);
  });

  it("stays in whole minor units", () => {
    expect(reversalDue({ netMinor: 1_000, paidMinor: 1_500, returnedMinor: 500 })).toBe(333);
  });
});
