import { describe, expect, it } from "vitest";
import { labelsFor } from "@markii/renderer/i18n";
import { orderStatus, webLink } from "./order-status";

const a = labelsFor("en").account;
const order = { status: "success", cancelledAt: null, financialStatus: "paid", fulfillmentStatus: "unfulfilled" } as const;

describe("orderStatus", () => {
  it("says the money, then the parcel", () => {
    expect(orderStatus(order, a)).toEqual(["Paid", "Not shipped yet"]);
    expect(orderStatus({ ...order, financialStatus: "partially_refunded", fulfillmentStatus: "fulfilled" }, a)).toEqual([
      "Partly refunded",
      "Shipped",
    ]);
  });

  it("says nothing about shipping when nothing ships, or when it is over", () => {
    expect(orderStatus({ ...order, fulfillmentStatus: "not_required" }, a)).toEqual(["Paid"]);
    expect(orderStatus({ ...order, financialStatus: "refunded" }, a)).toEqual(["Refunded"]);
    expect(orderStatus({ ...order, cancelledAt: new Date() }, a)).toEqual(["Cancelled"]);
  });
});

describe("webLink", () => {
  it("links only to web addresses", () => {
    expect(webLink("https://track.example/1")).toBe("https://track.example/1");
    expect(webLink("javascript:alert(1)")).toBeNull();
    expect(webLink("track.example/1")).toBeNull();
    expect(webLink(null)).toBeNull();
  });
});
