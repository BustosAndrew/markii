import { describe, expect, it } from "vitest";
import { chosenAddOnIds } from "./cart";

const listed = [
  { productId: 9, mandatory: true },
  { productId: 3, mandatory: false },
  { productId: 2, mandatory: false },
];

describe("chosenAddOnIds", () => {
  it("sorts and de-duplicates, so one choice is one line however it was sent", () => {
    expect(chosenAddOnIds(listed, [3, 2, 3])).toEqual([2, 3]);
    expect(chosenAddOnIds(listed, [2, 3])).toEqual([2, 3]);
  });

  it("drops a required add-on — the cart adds it to every line, so it must not split them", () => {
    expect(chosenAddOnIds(listed, [9, 3])).toEqual([3]);
  });

  it("drops an id the product never offered", () => {
    expect(chosenAddOnIds(listed, [77])).toEqual([]);
  });

  it("is empty when nothing was chosen", () => {
    expect(chosenAddOnIds(listed, undefined)).toEqual([]);
  });
});
