import { describe, expect, it } from "vitest";
import { receiptsMissing } from "./receipts-missing";
import { refundAlert, type RefundAlert } from "./refund-alert";

describe("the refund emails", () => {
  const ctx = (over: Partial<RefundAlert>): RefundAlert => ({
    kind: "outside", storeName: "Acme <b>\nSupply", orderId: 12, amountMinor: 1500, currency: "JPY", reason: null,
    livemode: true, orderUrl: "https://markii.shop/dashboard/orders/12", ...over,
  });

  it("write the amount in its own currency and keep the store's name out of the markup", () => {
    const mail = refundAlert(ctx({}));
    expect(mail.subject).toBe("Record a ¥1,500 refund: order #12 on Acme <b> Supply");
    expect(mail.html).not.toContain("<b>");
    for (const part of [mail.html, mail.text]) expect(part).toContain("https://markii.shop/dashboard/orders/12");
  });

  it("give Stripe's reason for a failed one, when it gave one", () => {
    expect(refundAlert(ctx({ kind: "failed", reason: "lost or stolen card" })).text).toContain("Stripe's reason: lost or stolen card.");
    expect(refundAlert(ctx({ kind: "failed" })).text).not.toContain("reason");
  });
});

describe("the missing receipts email", () => {
  const order = (orderId: number, over = {}) => ({ orderId, receipt: true, downloads: false, keys: false, url: `https://markii.shop/dashboard/orders/${orderId}`, ...over });
  const mail = (orders: ReturnType<typeof order>[], overDailyLimit = false) =>
    receiptsMissing({ storeName: "Acme", orders, overDailyLimit, ordersUrl: "https://markii.shop/dashboard/orders?siteId=1" });

  it("names each order and what it is missing", () => {
    const { subject, text } = mail([order(1), order(2, { downloads: true }), order(3, { receipt: false, downloads: true })]);
    expect(subject).toBe("3 customers have not had their order emails: Acme");
    expect(text).toContain("Order #1: receipt:");
    expect(text).toContain("Order #2: receipt and download links:");
    expect(text).toContain("Order #3: download links:");
    expect(text).not.toContain("in a day");
    expect(mail([order(4, { receipt: false, keys: true })]).text).toContain("Order #4: licence keys:");
  });

  it("links a single order, and shortens a long list", () => {
    expect(mail([order(7)], true).html).toContain("https://markii.shop/dashboard/orders/7");
    expect(mail([order(7)], true).text).toContain("in a day");
    expect(mail(Array.from({ length: 33 }, (_, i) => order(i + 1))).text).toContain("and 3 more");
  });
});
