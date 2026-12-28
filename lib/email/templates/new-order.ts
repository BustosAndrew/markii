import { button, money, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";
import { htmlAddress, htmlLines, htmlTotals, textAddress, textLines, textTotals, type OrderMailContext } from "./orders";

/**
 * "You have a new order" (§24, D66) — to the merchant, not the shopper.
 *
 * Markii's own mail, so it goes via `sendPlatformMail`, and in English like the
 * rest of Markii. Line names are the store's own, not the shopper's language.
 */
export type NewOrderContext = {
  /** Built without a language, so amounts and labels are the merchant's. */
  order: OrderMailContext;
  provider: "x402" | "stripe" | "free";
  /** Null for an agent's purchase that left no address. */
  customerEmail: string | null;
  /** Licence keys the store has run out of and owes this customer (D97). */
  keysOwed: number;
  /** The order in the dashboard. */
  url: string;
  /** Where this mail is switched off. */
  settingsUrl: string;
};

export function newOrder(ctx: NewOrderContext): RenderedEmail {
  const { order } = ctx;
  // A merchant chooses this name, and it lands in a subject line.
  const store = order.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const total = money(order.totalMinor, order.currency);
  const who = ctx.customerEmail
    ? `${ctx.customerEmail} placed order #${order.orderNumber} on ${store}.`
    : `Order #${order.orderNumber} was placed on ${store}. The buyer left no email address.`;
  // x402 settles on a test network (`lib/x402.ts`): never let it read as money received.
  const paid =
    ctx.provider === "x402"
      ? "Paid with x402 (USDC) on a test network, so no real money was received. Do not ship goods against it."
      : order.totalMinor === 0
        ? "Nothing was due."
        : "Paid through Stripe.";
  const owed =
    ctx.keysOwed > 0
      ? `You have run out of licence keys, so this customer is still owed ${ctx.keysOwed}. Add keys to the product and Markii emails them the ${ctx.keysOwed === 1 ? "key" : "keys"}.`
      : null;
  const reply = ctx.customerEmail ? "Reply to this email to write to the customer." : null;
  const off = `You can turn these emails off in the settings for ${store}: ${ctx.settingsUrl}`;

  return {
    subject: `New order #${order.orderNumber} on ${store}: ${total}`,
    html: renderHtml({
      storeName: "Markii",
      heading: `New order: ${total}`,
      blocks: [
        paragraph(who),
        paragraph(paid),
        ...(owed ? [paragraph(owed)] : []),
        htmlLines(order),
        htmlTotals(order),
        ...htmlAddress(order),
        button("View order", ctx.url),
        ...(reply ? [paragraph(reply)] : []),
        paragraph(off),
      ],
    }),
    text: renderText([
      `New order: ${total}`,
      "",
      who,
      paid,
      ...(owed ? [owed] : []),
      "",
      ...textLines(order),
      "",
      ...textTotals(order),
      ...textAddress(order),
      "",
      `View order: ${ctx.url}`,
      ...(reply ? ["", reply] : []),
      "",
      off,
    ]),
  };
}
