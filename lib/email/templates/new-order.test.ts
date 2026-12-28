import { describe, expect, it } from "vitest";
import { newOrder, type NewOrderContext } from "./new-order";

/** What the merchant is told about an order: the facts, and never money that did not arrive. */
const ctx = (over: Partial<NewOrderContext> = {}): NewOrderContext => ({
  order: {
    storeName: "Acme Supply",
    orderNumber: 1042,
    currency: "USD",
    lines: [{ title: "Notebook <b>A5</b>", variantTitle: "Grid", sku: "FN-01", quantity: 2, totalMinor: 3000 }],
    subtotalMinor: 3000,
    discountMinor: 0,
    taxMinor: 240,
    shippingMinor: 500,
    totalMinor: 3740,
  },
  provider: "stripe",
  customerEmail: "buyer@example.com",
  keysOwed: 0,
  url: "https://markii.shop/dashboard/orders/1042",
  settingsUrl: "https://markii.shop/dashboard/websites/acme",
  ...over,
});

describe("the new-order email", () => {
  it("says so when the customer is owed licence keys, and only then", () => {
    expect(newOrder(ctx({ keysOwed: 2 })).text).toContain("still owed 2. Add keys to the product and Markii emails them the keys.");
    expect(newOrder(ctx()).text).not.toContain("licence");
  });

  it("says who bought what for how much, in both parts, and how to switch it off", () => {
    const mail = newOrder(ctx());
    expect(mail.subject).toBe("New order #1042 on Acme Supply: $37.40");
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain("buyer@example.com placed order #1042");
      expect(part).toContain("Paid through Stripe.");
      expect(part).toContain("https://markii.shop/dashboard/orders/1042");
      expect(part).toContain("https://markii.shop/dashboard/websites/acme");
      expect(part).toContain("$5.00");
    }
    expect(mail.html).not.toContain("<b>A5</b>");
  });

  it("says where it goes and how, and escapes what the buyer typed (D88)", () => {
    const c = ctx();
    const mail = newOrder({
      ...c,
      order: { ...c.order, address: ["Ada <i>L</i>", "1 Test St", "Denver, CO 80202", "United States"], shippingMethod: "Express" },
    });
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain("Denver, CO 80202");
      expect(part).toContain("Express");
    }
    expect(mail.html).not.toContain("<i>L</i>");
    // Nothing to say about an order that gave none.
    expect(newOrder(c).text).not.toContain("Address");
  });

  it("never lets a test-network payment read as money received", () => {
    const mail = newOrder(ctx({ provider: "x402" }));
    expect(mail.text).toContain("no real money was received");
    expect(mail.text).not.toContain("Paid through Stripe");
  });

  it("offers no reply when the buyer left no address", () => {
    const mail = newOrder(ctx({ customerEmail: null }));
    expect(mail.text).toContain("The buyer left no email address.");
    expect(mail.text).not.toContain("Reply to this email");
  });

  it("claims no payment for an order that cost nothing", () => {
    const free = ctx();
    expect(newOrder({ ...free, order: { ...free.order, totalMinor: 0 } }).text).toContain("Nothing was due.");
  });

  it("keeps a store name from breaking the subject line", () => {
    const c = ctx();
    expect(newOrder({ ...c, order: { ...c.order, storeName: "Acme\nBcc: x@example.com" } }).subject).not.toContain("\n");
  });
});
