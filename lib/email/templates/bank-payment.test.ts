import { describe, expect, it } from "vitest";
import { bankPaymentNotice, paymentNotCompleted, paymentOnItsWay } from "./bank-payment";

const ctx = {
  storeName: "Tea <House>",
  items: [{ title: "Mug", note: "Blue", quantity: 2, amountMinor: 2000 }],
  totalMinor: 2000,
  currency: "JPY",
  supportEmail: "help@tea.example",
};

describe("emails about a bank payment", () => {
  it("tell the shopper to wait, with nothing to press, so nobody pays twice", () => {
    const mail = paymentOnItsWay(ctx);
    expect(mail.subject).toBe("Your payment is on its way — Tea <House>");
    expect(mail.text).toContain("¥2,000");
    expect(mail.text).toContain("Please do not pay again.");
    expect(mail.html).not.toContain("<a href=\"http");
    expect(mail.html).not.toContain("Tea <House>");
  });

  it("say when it failed, in the shopper's language, with a way back to the cart", () => {
    const mail = paymentNotCompleted({ ...ctx, lang: "fr", cartUrl: "https://tea.example/fr/cart?recover=t" });
    expect(mail.text).toContain("https://tea.example/fr/cart?recover=t");
    expect(mail.text).not.toContain("Your bank");
  });

  it("tell the merchant what to do, and never call it an order", () => {
    const notice = (what: "waiting" | "failed") =>
      bankPaymentNotice({ what, storeName: "Tea", totalMinor: 2000, currency: "USD", customerEmail: null, items: ["2 × Mug"], url: "https://markii.shop/dashboard/orders" });
    expect(notice("waiting").text).toContain("Don't send anything yet.");
    expect(notice("failed").text).toContain("so no order was made");
    expect(notice("failed").text).not.toContain("Reply to this email");
  });
});
