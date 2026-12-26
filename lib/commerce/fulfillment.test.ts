import { describe, expect, it } from "vitest";
import { fulfillmentStatusOf, unitsToShip } from "./fulfillment";

const line = (over: Partial<Parameters<typeof unitsToShip>[0]> = {}) => ({
  quantity: 2,
  quantityFulfilled: 0,
  quantityRefunded: 0,
  requiresShipping: true,
  ...over,
});
const download = line({ requiresShipping: false });

describe("unitsToShip", () => {
  it("leaves out what was sent, refunded, or never ships", () => {
    expect(unitsToShip(line())).toBe(2);
    expect(unitsToShip(line({ quantityFulfilled: 1 }))).toBe(1);
    expect(unitsToShip(line({ quantityRefunded: 1 }))).toBe(1);
    expect(unitsToShip(download)).toBe(0);
  });

  it("never goes below zero when a unit is refunded after it was sent", () => {
    expect(unitsToShip(line({ quantityFulfilled: 2, quantityRefunded: 1 }))).toBe(0);
  });

  it("treats a line from before it was recorded as something to send", () => {
    expect(unitsToShip(line({ requiresShipping: null }))).toBe(2);
  });
});

describe("fulfillmentStatusOf", () => {
  it("asks for nothing on an order of downloads", () => {
    expect(fulfillmentStatusOf([download])).toBe("not_required");
  });

  it("asks only for the parcel on a mixed order, and is done once it is sent", () => {
    expect(fulfillmentStatusOf([download, line()])).toBe("unfulfilled");
    expect(fulfillmentStatusOf([download, line({ quantityFulfilled: 1 })])).toBe("partially_fulfilled");
    expect(fulfillmentStatusOf([download, line({ quantityFulfilled: 2 })])).toBe("fulfilled");
  });

  it("stops asking once what was left is refunded", () => {
    expect(fulfillmentStatusOf([line({ quantityRefunded: 2 })])).toBe("not_required");
    expect(fulfillmentStatusOf([line({ quantityFulfilled: 1, quantityRefunded: 1 })])).toBe("fulfilled");
    expect(fulfillmentStatusOf([line({ quantityRefunded: 1 })])).toBe("unfulfilled");
  });
});
