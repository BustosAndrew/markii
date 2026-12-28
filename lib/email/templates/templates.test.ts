import { describe, expect, it } from "vitest";
import { LANGUAGE_CODES } from "@markii/renderer/languages";
import { abandonedCart } from "./cart";
import { digitalDelivery } from "./delivery";
import { fillMail, MAIL_CATALOGUES, mailStrings } from "./i18n";
import {
  cancellationNotice,
  orderConfirmation,
  refundNotice,
  shippingNotice,
  type OrderMailContext,
} from "./orders";

/**
 * Transactional mail templates.
 *
 * These are the only part of Markii a shopper reads, so the tests are about
 * **what the email claims** rather than how it looks: that money is formatted
 * from the currency's own exponent (D31), that merchant-controlled strings
 * cannot break out into markup, and that a refund nobody has actually processed
 * is never described as one.
 */

const base: OrderMailContext = {
  storeName: "Acme Supply",
  orderNumber: 1042,
  currency: "USD",
  lines: [
    { title: "Field Notebook", variantTitle: "Grid", sku: "FN-01", quantity: 2, totalMinor: 3000 },
    { title: "Pencil", variantTitle: null, sku: null, quantity: 1, totalMinor: 250 },
  ],
  subtotalMinor: 3250,
  discountMinor: 0,
  taxMinor: 0,
  shippingMinor: 0,
  totalMinor: 3250,
  orderUrl: null,
  supportEmail: null,
};

describe("orderConfirmation", () => {
  it("formats money from the currency, never as raw minor units", () => {
    const mail = orderConfirmation(base);
    // The bug this replaces printed `3250 USD` into a customer's receipt.
    expect(mail.html).toContain("$32.50");
    expect(mail.text).toContain("$32.50");
    expect(mail.text).not.toMatch(/\b3250\b/);
  });

  it("tells a guest which address their membership is waiting for, and nobody else", () => {
    const membership = { tiers: ["Gold", "Club"], email: "ada@example.com", accountUrl: "https://acme.test/account" };
    const mail = orderConfirmation({ ...base, membership });
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("Gold, Club");
      expect(body).toContain("sign in to Acme Supply with ada@example.com");
      expect(body).toContain("https://acme.test/account");
    }
    expect(orderConfirmation(base).text).not.toContain("membership");
  });

  it("uses the currency's own exponent for a zero-decimal currency", () => {
    // JPY has no minor units. A hardcoded /100 renders ¥3,250 as ¥32.50 — the
    // customer is quoted 1/100th of the price (D31).
    const mail = orderConfirmation({ ...base, currency: "JPY", subtotalMinor: 3250, totalMinor: 3250 });
    expect(mail.text).toContain("¥3,250");
    expect(mail.text).not.toContain("32.50");
  });

  it("escapes merchant-controlled titles instead of emitting them as markup", () => {
    const mail = orderConfirmation({
      ...base,
      lines: [
        {
          title: '<script>alert(1)</script> & "quotes"',
          variantTitle: null,
          sku: null,
          quantity: 1,
          totalMinor: 100,
        },
      ],
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.html).toContain("&amp;");
  });

  it("omits zero discount, tax and shipping rather than claiming them", () => {
    // An explicit "Tax $0.00" reads as a statement that tax was assessed and
    // came to nothing, which on an unconfigured store is not true.
    const mail = orderConfirmation(base);
    expect(mail.text).not.toContain("Tax:");
    expect(mail.text).not.toContain("Shipping:");
    expect(mail.text).not.toContain("Discount:");
  });

  it("shows discount, tax and shipping when they are real", () => {
    const mail = orderConfirmation({
      ...base,
      discountMinor: 500,
      taxMinor: 260,
      shippingMinor: 495,
      totalMinor: 3505,
    });
    expect(mail.text).toContain("Discount: -$5.00");
    expect(mail.text).toContain("Tax: $2.60");
    expect(mail.text).toContain("Shipping: $4.95");
    expect(mail.text).toContain("Total: $35.05");
  });

  it("renders the stored total, not a re-derived one", () => {
    // If the parts and the total ever disagree, the customer's receipt must
    // show what was charged.
    const mail = orderConfirmation({ ...base, totalMinor: 9999 });
    expect(mail.text).toContain("Total: $99.99");
  });

  it("always produces both a text and an html part", () => {
    // text/plain is what screen readers and agents parsing a receipt read.
    const mail = orderConfirmation(base);
    expect(mail.text.length).toBeGreaterThan(0);
    expect(mail.html.length).toBeGreaterThan(0);
    expect(mail.subject).toContain("1042");
  });
});

describe("shippingNotice", () => {
  it("does not announce a second parcel when it only corrects the first (D98)", () => {
    const mail = shippingNotice({
      order: base,
      carrier: "UPS",
      trackingNumber: "RIGHT1",
      trackingUrl: null,
      shipped: [{ title: "Pencil", quantity: 1 }],
      partial: false,
      correction: true,
    });
    expect(mail.subject).toBe("Delivery details for order #1042 — Acme Supply");
    expect(mail.text).toContain("RIGHT1");
    expect(mail.text).toContain("instead of any we sent before");
    expect(mail.text).not.toContain("has shipped");
  });

  it("says only part of the order shipped when that is true", () => {
    const mail = shippingNotice({
      order: base,
      carrier: "Royal Mail",
      trackingNumber: "AB123",
      trackingUrl: null,
      shipped: [{ title: "Field Notebook", quantity: 1 }],
      partial: true,
    });
    expect(mail.text).toContain("Some of order #1042 has shipped");
    expect(mail.text).toContain("The rest will follow separately");
  });

  it("does not hedge when the whole order shipped", () => {
    const mail = shippingNotice({
      order: base,
      carrier: null,
      trackingNumber: null,
      trackingUrl: null,
      shipped: [{ title: "Field Notebook", quantity: 2 }],
      partial: false,
    });
    expect(mail.text).not.toContain("Some of order");
    expect(mail.text).toContain("has shipped");
  });

  it("includes tracking details only when they exist", () => {
    const mail = shippingNotice({
      order: base,
      carrier: null,
      trackingNumber: null,
      trackingUrl: null,
      shipped: [{ title: "Pencil", quantity: 1 }],
      partial: false,
    });
    expect(mail.text).not.toContain("Carrier:");
    expect(mail.text).not.toContain("Tracking:");
  });
});

describe("refundNotice", () => {
  it("does not promise a card reversal for a refund the merchant sent themselves", () => {
    // The load-bearing assertion in this file. Every refund today is `manual`:
    // Markii never held the money and x402 has no reversal at all.
    const mail = refundNotice({
      order: base,
      refundedMinor: 3000,
      lines: [{ title: "Field Notebook", quantity: 2 }],
      settled: false,
      rail: "manual",
    });
    expect(mail.text).not.toContain("original payment method");
    expect(mail.text).toContain("sent by the store directly");
    expect(mail.text).toContain("$30.00");
  });

  it("describes a processor refund as reaching the original payment method", () => {
    const mail = refundNotice({
      order: base,
      refundedMinor: 3000,
      lines: [],
      settled: true,
      rail: "stripe",
    });
    expect(mail.text).toContain("original payment method");
  });

  it("puts the amount in the subject, so it is legible without opening", () => {
    const mail = refundNotice({
      order: base,
      refundedMinor: 1250,
      lines: [],
      settled: false,
      rail: "manual",
    });
    expect(mail.subject).toContain("$12.50");
  });
});

describe("cancellationNotice", () => {
  it("says the customer was not charged when nothing was refunded", () => {
    const mail = cancellationNotice({ order: base, reason: "Out of stock", refundedMinor: 0 });
    expect(mail.text).toContain("You have not been charged");
    expect(mail.text).toContain("Out of stock");
  });

  it("reports a refund when one exists rather than claiming no charge", () => {
    const mail = cancellationNotice({ order: base, reason: "Duplicate", refundedMinor: 3250 });
    expect(mail.text).not.toContain("You have not been charged");
    expect(mail.text).toContain("$32.50");
  });
});

describe("digitalDelivery", () => {
  const item = {
    name: "Preset Pack.zip",
    url: "https://acme.markii.shop/download/abc123token",
    downloadLimit: 3,
    expiresOn: "September 1, 2026",
    sizeLabel: "12 MB",
  };

  it("carries the full download URL in the text part", () => {
    // The link is the entitlement. A shopper whose client blocks the styled
    // version still has to be able to copy it.
    const mail = digitalDelivery({
      storeName: "Acme Supply",
      orderNumber: 1042,
      items: [item],
      licenceKeys: [],
    });
    expect(mail.text).toContain("https://acme.markii.shop/download/abc123token");
  });

  it("states the download limit and expiry, which are the terms being imposed", () => {
    const mail = digitalDelivery({
      storeName: "Acme Supply",
      orderNumber: 1042,
      items: [item],
      licenceKeys: [],
    });
    expect(mail.text).toContain("3 downloads");
    expect(mail.text).toContain("available until September 1, 2026");
  });

  it("says unlimited rather than omitting the limit line", () => {
    const mail = digitalDelivery({
      storeName: "Acme Supply",
      orderNumber: 1042,
      items: [{ ...item, downloadLimit: null, expiresOn: null }],
      licenceKeys: [],
    });
    expect(mail.text).toContain("Unlimited downloads");
  });

  it("never talks about downloads when there are only licence keys", () => {
    for (const lang of ["en", "es", "fr", "de", "it", "pt", "ja"]) {
      const mail = digitalDelivery({ storeName: "S", orderNumber: 7, items: [], licenceKeys: [{ key: "K-1", productName: "App" }], lang });
      for (const part of [mail.subject, mail.html, mail.text]) {
        expect(part).not.toMatch(/download|descarga|téléchargement|ダウンロード/i);
      }
      expect(mail.text).not.toMatch(/\b0\b/);
      expect(mail.text).toContain("K-1");
    }
  });

  it("tells the buyer when some of their keys are still to come", () => {
    const base = { storeName: "S", orderNumber: 1, currency: "USD", lines: [], subtotalMinor: 0, discountMinor: 0, taxMinor: 0, shippingMinor: 0, totalMinor: 0 };
    expect(orderConfirmation({ ...base, keysOwed: true }).text).toContain("are not ready yet");
    expect(orderConfirmation(base).text).not.toContain("not ready yet");
  });

  it("lists licence keys with the product they belong to", () => {
    const mail = digitalDelivery({
      storeName: "Acme Supply",
      orderNumber: 1042,
      items: [item],
      licenceKeys: [{ key: "AAAA-BBBB", productName: "Preset Pack" }],
    });
    expect(mail.text).toContain("Preset Pack: AAAA-BBBB");
    expect(mail.html).toContain("AAAA-BBBB");
  });

  it("uses singular wording for a single download", () => {
    const one = digitalDelivery({ storeName: "S", orderNumber: 1, items: [item], licenceKeys: [] });
    const two = digitalDelivery({
      storeName: "S",
      orderNumber: 1,
      items: [item, { ...item, name: "Second.zip" }],
      licenceKeys: [],
    });
    expect(one.subject).toContain("Your download is ready");
    expect(two.subject).toContain("Your downloads are ready");
  });
});

/**
 * Order mail in the shopper's language (D55). The catalogue is typed, so a
 * missing key fails the build; what the type cannot see is a translation that
 * drops or renames a `{placeholder}` — "Commande n° confirmée" with no number,
 * or a receipt that prints `{store}` to a customer.
 */
describe("mail catalogues", () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it("has a catalogue for every storefront language", () => {
    expect(Object.keys(MAIL_CATALOGUES).sort()).toEqual([...LANGUAGE_CODES].sort());
  });

  for (const [lang, strings] of Object.entries(MAIL_CATALOGUES)) {
    it(`${lang}: every string is filled and keeps English's placeholders`, () => {
      for (const [key, en] of Object.entries(MAIL_CATALOGUES.en)) {
        const text = strings[key as keyof typeof strings];
        expect(text.trim(), `${lang}.${key}`).not.toBe("");
        expect(placeholders(text), `${lang}.${key}`).toEqual(placeholders(en));
      }
    });
  }

  it("falls back to English for no language or an unknown one", () => {
    expect(mailStrings(null)).toBe(MAIL_CATALOGUES.en);
    expect(mailStrings("xx")).toBe(MAIL_CATALOGUES.en);
  });

  it("leaves an unknown placeholder visible rather than blank", () => {
    expect(fillMail("{a} and {b}", { a: 1 })).toBe("1 and {b}");
  });
});

describe("translated order mail", () => {
  it("writes a French receipt in French, with no English left over", () => {
    const mail = orderConfirmation({ ...base, lang: "fr" });
    expect(mail.subject).toBe("Commande n° 1042 confirmée — Acme Supply");
    expect(mail.html).toContain('lang="fr"');
    expect(mail.html).toContain("Merci pour votre commande");
    expect(mail.html).toContain("Qté 2");
    // Amounts in French form too — decimal comma, as the /fr/ storefront shows them.
    expect(mail.html).toMatch(/32,50\s\$US/u);
    expect(mail.text).not.toContain("$32.50");
    expect(mail.text).toContain("Merci pour votre commande");
    for (const english of ["Thanks for your order", "Qty", "Subtotal"]) {
      expect(mail.html).not.toContain(english);
      expect(mail.text).not.toContain(english);
    }
  });

  it("keeps the store's own names — they arrive translated, the template does not touch them", () => {
    const mail = orderConfirmation({ ...base, lang: "de" });
    expect(mail.html).toContain("Field Notebook");
    expect(mail.html).toContain("Grid");
  });

  it("writes digital delivery and the cart reminder in the shopper's language", () => {
    const delivery = digitalDelivery({
      storeName: "Acme Supply",
      orderNumber: 7,
      items: [{ name: "guide.pdf", url: "https://x.test/d/1", downloadLimit: 3, expiresOn: "1 janvier 2027", sizeLabel: null }],
      licenceKeys: [],
      lang: "fr",
    });
    expect(delivery.html).toContain("Votre téléchargement est prêt");
    expect(delivery.html).toContain("disponible jusqu’au 1 janvier 2027");
    expect(delivery.html).toContain('lang="fr"');

    const cart = abandonedCart({
      storeName: "Acme Supply",
      items: [{ name: "Carnet", quantity: 1, unitPriceMinor: 1500 }],
      subtotalMinor: 1500,
      currency: "EUR",
      recoverUrl: "https://x.test/fr/cart?recover=t",
      stopUrl: "https://a.example/cart-reminders/x", supportEmail: null,
      lang: "fr",
    });
    expect(cart.html).toContain("Vous avez oublié quelque chose");
    expect(cart.html).not.toContain("You left something behind");
  });
});
