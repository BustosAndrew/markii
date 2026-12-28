import { describe, expect, it } from "vitest";
import { receiptsMissing } from "./receipts-missing";
import { undelivered } from "./undelivered";
import { connectionLost } from "./connection-lost";
import { taxNotRecorded } from "./tax-not-recorded";
import { refundAlert, type RefundAlert } from "./refund-alert";

describe("the refund emails", () => {
  const ctx = (over: Partial<RefundAlert>): RefundAlert => ({
    kind: "outside", storeName: "Acme <b>\nSupply", orderNumber: 12, amountMinor: 1500, currency: "JPY", reason: null,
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
  const order = (orderNumber: number, over = {}) => ({ orderNumber, receipt: true, downloads: false, keys: false, url: `https://markii.shop/dashboard/orders/${orderNumber}`, ...over });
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

describe("the returned order emails email", () => {
  const mail = (n: number) =>
    undelivered({
      storeName: "Acme <b>",
      orders: Array.from({ length: n }, (_, i) => ({ orderNumber: i + 1, url: `https://markii.shop/dashboard/orders/${i + 1}` })),
      ordersUrl: "https://markii.shop/dashboard/orders?siteId=1",
    });

  it("links a single order, and shortens a long list", () => {
    expect(mail(1).subject).toBe("Your order emails are not reaching a customer: Acme <b>");
    expect(mail(1).html).toContain("https://markii.shop/dashboard/orders/1");
    expect(mail(1).html).not.toContain("<b>");
    expect(mail(33).text).toContain("and 3 more");
  });
});

describe("the missing tax records email", () => {
  const item = (kind: "sale" | "refund", orderNumber: number) => ({ kind, orderNumber, url: `https://markii.shop/dashboard/orders/${orderNumber}` });
  const mail = (items: ReturnType<typeof item>[], yours = false) =>
    taxNotRecorded({ items, reason: "Stripe Tax isn't <active>", yours, integrationsUrl: "https://markii.shop/dashboard/integrations" });

  it("says what is missing and which way the report is wrong", () => {
    expect(mail([item("sale", 1)]).subject).toBe("A sale is missing from your Stripe Tax report");
    expect(mail([item("sale", 1)]).text).toContain("it is short.");
    expect(mail([item("refund", 2), item("refund", 3)]).subject).toBe("2 refunds are missing from your Stripe Tax report");
    expect(mail([item("refund", 2)]).text).toContain("it is too high.");
    expect(mail([item("sale", 1), item("refund", 2)]).text).toContain("- Refund on order #2: https://");
  });

  it("asks for something only when the merchant can fix it", () => {
    expect(mail([item("sale", 1)]).text).toContain("You do not need to do anything yet.");
    const theirs = mail(Array.from({ length: 33 }, (_, i) => item("sale", i + 1)), true);
    expect(theirs.text).toContain("Check your Stripe connection: https://markii.shop/dashboard/integrations");
    expect(theirs.text).toContain("and 3 more");
    expect(theirs.html).not.toContain("<active>");
  });
});

describe("the emails about a domain that stopped working", () => {
  it("say where the store still opens, and keep its name out of the markup", () => {
    const mail = connectionLost({
      kind: "store", domain: "shop.example", storeName: "Acme <b>\nSupply", storefrontUrl: "https://acme.markii.shop",
      settingsUrl: "https://markii.shop/dashboard/settings/domains",
    });
    expect(mail.subject).toBe("shop.example no longer opens Acme <b> Supply");
    expect(mail.html).not.toContain("<b>");
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain("https://acme.markii.shop");
      expect(part).toContain("https://markii.shop/dashboard/settings/domains");
    }
  });

  it("say that customers still get their emails", () => {
    const { subject, text } = connectionLost({ kind: "email", domain: "acme.example", settingsUrl: "https://markii.shop/dashboard/settings/email" });
    expect(subject).toBe("We can no longer send your email from acme.example");
    expect(text).toContain("Your customers still get their emails.");
  });
});
