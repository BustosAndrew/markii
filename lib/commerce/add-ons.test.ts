import { describe, expect, it } from "vitest";
import { addOnUnits, renews } from "./add-ons";

describe("addOnUnits", () => {
  it("counts one add-on per unit of the line it rides on, across lines", () => {
    const units = addOnUnits([
      { quantity: 2, addOns: [{ productId: 7 }, { productId: 8 }] },
      { quantity: 3, addOns: [{ productId: 7 }] },
      { quantity: 5, addOns: [] },
      { quantity: 1 },
    ]);
    expect([...units]).toEqual([[7, 5], [8, 2]]);
  });
});

describe("renews", () => {
  it("is true only of a membership Stripe renews", () => {
    expect(renews({ grantsRenewalInterval: "none" })).toBe(false);
    expect(renews({ grantsRenewalInterval: "month" })).toBe(true);
  });
});
