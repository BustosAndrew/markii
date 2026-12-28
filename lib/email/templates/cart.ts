import {
  button,
  esc,
  lineTable,
  money,
  paragraph,
  renderHtml,
  renderText,
  type RenderedEmail,
} from "./layout";
import { fillMail, mailStrings } from "./i18n";

/**
 * Abandoned-cart recovery mail (§24, D27).
 *
 * **This is the one merchant email a shopper did not ask for**, and the copy is
 * shaped by that. Order confirmations, shipping notices and delivery links are
 * all responses to something the shopper did; this one arrives because they
 * *stopped*. So it says plainly why it was sent, it goes out **once**, and it
 * never manufactures urgency — no invented stock scarcity, no countdown, no
 * "your cart is about to expire" when it lives for a fortnight. A recovery email
 * that lies about timing is the same fabrication rule the rest of the codebase
 * refuses, pointed at a customer instead of a merchant. And it always carries a way
 * to stop them (D150): without one, reporting it as spam was the only way, which
 * also ended that shopper's receipts.
 */

export type AbandonedCartItem = {
  name: string;
  quantity: number;
  unitPriceMinor: number;
};

export type AbandonedCartContext = {
  storeName: string;
  items: AbandonedCartItem[];
  subtotalMinor: number;
  currency: string;
  /** Restores the cart on the storefront. The token in it *is* the cart. */
  recoverUrl: string;
  supportEmail: string | null;
  /** Where the shopper stops these (D150). Never optional: this mail may not go out without it. */
  stopUrl: string;
  /** The storefront language the cart was last used in (`carts.language`, D55). */
  lang?: string | null;
};

export function abandonedCart(ctx: AbandonedCartContext): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const store = { store: ctx.storeName };
  const subtotal = fillMail(t.cartSubtotal, { amount: money(ctx.subtotalMinor, ctx.currency, ctx.lang) });
  const lines = ctx.items.map((i) => ({
    title: i.name,
    quantity: i.quantity,
    amount: money(i.unitPriceMinor * i.quantity, ctx.currency, ctx.lang),
  }));

  const html = renderHtml({
    storeName: ctx.storeName,
    heading: t.cartHeading,
    lang: ctx.lang,
    blocks: [
      paragraph(fillMail(t.cartBody, store)),
      lineTable(lines, t.qty),
      paragraph(subtotal),
      button(t.cartReturn, ctx.recoverUrl),
      /**
       * Shipping and tax are deliberately absent, not forgotten: neither is
       * known until an address is entered, and printing a total here that
       * checkout then contradicts is worse than printing no total.
       */
      paragraph(t.cartShippingTax),
    ],
    footer: [
      // Says why it arrived. A shopper who cannot tell why they got a message
      // reasonably treats it as spam — and reports it as such.
      `${fillMail(t.cartWhy, { store: esc(ctx.storeName) })} ${t.cartOnce}`,
      ...(ctx.supportEmail ? [fillMail(t.cartQuestions, { email: esc(ctx.supportEmail) })] : []),
      `<a href="${esc(ctx.stopUrl)}" style="color:inherit">${esc(fillMail(t.cartStop, store))}</a>`,
    ],
  });

  const text = renderText([
    t.cartHeading,
    "",
    fillMail(t.cartBody, store),
    "",
    ...ctx.items.map(
      (i) => `- ${i.name}${i.quantity > 1 ? ` x ${i.quantity}` : ""}  ${money(i.unitPriceMinor * i.quantity, ctx.currency, ctx.lang)}`,
    ),
    "",
    subtotal,
    t.cartShippingTax,
    "",
    ctx.recoverUrl,
    "",
    fillMail(t.cartWhy, store),
    t.cartOnce,
    ...(ctx.supportEmail ? [fillMail(t.cartQuestions, { email: ctx.supportEmail })] : []),
    "",
    `${fillMail(t.cartStop, store)}: ${ctx.stopUrl}`,
  ]);

  return { subject: fillMail(t.cartSubject, store), html, text };
}
