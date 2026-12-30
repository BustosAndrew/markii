import { describe, expect, it } from "vitest";
import { EXAMPLE_ORG_ID, exampleOrder, exampleOrders, refuseExampleSignIn } from "./example-store";

describe("the example store's account", () => {
  it("adds up like a real order", () => {
    for (const { order, lines } of exampleOrders()) {
      expect(lines.reduce((sum, l) => sum + l.subtotalMinor, 0)).toBe(order.subtotalMinor);
      expect(order.amountCents).toBe(order.subtotalMinor + order.shippingMinor);
    }
  });

  it("knows its own order numbers and no others", () => {
    expect(exampleOrder(1027)?.lines).toHaveLength(2);
    expect(exampleOrder(1)).toBeNull();
  });

  it("refuses a real account there, and only there", () => {
    expect(() => refuseExampleSignIn({ orgId: EXAMPLE_ORG_ID })).toThrow();
    expect(() => refuseExampleSignIn({ orgId: "org_someone" })).not.toThrow();
  });
});
