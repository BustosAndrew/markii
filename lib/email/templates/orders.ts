import {
  button,
  esc,
  lineTable,
  money,
  paragraph,
  paragraphLines,
  renderHtml,
  renderText,
  totalRow,
  totalsTable,
  type RenderedEmail,
} from "./layout";
import { fillMail, mailStrings, type MailStrings } from "./i18n";

/**
 * Transactional order mail (§6).
 *
 * Every template is a **pure function** of an order snapshot: no database, no
 * clock, no environment. That is what makes them testable, and the arithmetic
 * shown to a customer is exactly the arithmetic that was stored — these render
 * `subtotalMinor`/`taxMinor`/`shippingMinor` as they were frozen onto the order,
 * and never re-derive a total from the parts. A receipt that disagrees with the
 * charge is a support ticket at best.
 */

export type OrderMailLine = {
  title: string;
  variantTitle?: string | null;
  sku?: string | null;
  quantity: number;
  totalMinor: number;
};

export type OrderMailContext = {
  storeName: string;
  orderNumber: number;
  currency: string;
  lines: OrderMailLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  shippingMinor: number;
  /** What was actually charged. Rendered, never recomputed. */
  totalMinor: number;
  /** Where it goes, a string per line of the address, and the delivery option by name (D88). */
  address?: string[];
  shippingMethod?: string | null;
  /** Where the shopper can look the order up, when the store has such a page. */
  orderUrl?: string | null;
  /** Memberships a guest bought, waiting for the account with `email` (D89). */
  membership?: { tiers: string[]; email: string; accountUrl: string } | null;
  /** Some of its licence keys had run out, and come in a later email (D97). */
  keysOwed?: boolean;
  supportEmail?: string | null;
  /**
   * The storefront language the shopper bought in (`orders.language`, D55), or
   * null for the store's own. Picks Markii's wording (`./i18n`); line titles
   * arrive already translated (`localizedOrderLines`).
   */
  lang?: string | null;
};

function lineNote(line: OrderMailLine, t: MailStrings): string | null {
  const parts = [line.variantTitle, line.sku ? fillMail(t.sku, { sku: line.sku }) : null].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function htmlLines(ctx: OrderMailContext): string {
  const t = mailStrings(ctx.lang);
  return lineTable(
    ctx.lines.map((l) => ({
      title: l.title,
      note: lineNote(l, t),
      quantity: l.quantity,
      amount: money(l.totalMinor, ctx.currency, ctx.lang),
    })),
    t.qty,
  );
}

export function textLines(ctx: OrderMailContext): string[] {
  const t = mailStrings(ctx.lang);
  return ctx.lines.map((l) => {
    const note = lineNote(l, t);
    return `  ${l.quantity} x ${l.title}${note ? ` (${note})` : ""} — ${money(l.totalMinor, ctx.currency, ctx.lang)}`;
  });
}

/**
 * The money block.
 *
 * Discount, tax and shipping rows are **omitted when zero** rather than shown as
 * `$0.00`: a shopper scanning a receipt for "was I charged tax?" reads an
 * explicit zero as a claim, and on a rail with no tax configured that claim
 * would be one we cannot stand behind.
 */
export function htmlTotals(ctx: OrderMailContext): string {
  const t = mailStrings(ctx.lang);
  const rows = [totalRow(t.subtotal, money(ctx.subtotalMinor, ctx.currency, ctx.lang))];
  if (ctx.discountMinor > 0) {
    rows.push(totalRow(t.discount, `−${money(ctx.discountMinor, ctx.currency, ctx.lang)}`));
  }
  if (ctx.shippingMinor > 0) rows.push(totalRow(t.shipping, money(ctx.shippingMinor, ctx.currency, ctx.lang)));
  if (ctx.taxMinor > 0) rows.push(totalRow(t.tax, money(ctx.taxMinor, ctx.currency, ctx.lang)));
  rows.push(totalRow(t.total, money(ctx.totalMinor, ctx.currency, ctx.lang), true));
  return totalsTable(rows);
}

export function textTotals(ctx: OrderMailContext): string[] {
  const t = mailStrings(ctx.lang);
  const out = [`  ${t.subtotal}: ${money(ctx.subtotalMinor, ctx.currency, ctx.lang)}`];
  if (ctx.discountMinor > 0) out.push(`  ${t.discount}: -${money(ctx.discountMinor, ctx.currency, ctx.lang)}`);
  if (ctx.shippingMinor > 0) out.push(`  ${t.shipping}: ${money(ctx.shippingMinor, ctx.currency, ctx.lang)}`);
  if (ctx.taxMinor > 0) out.push(`  ${t.tax}: ${money(ctx.taxMinor, ctx.currency, ctx.lang)}`);
  out.push(`  ${t.total}: ${money(ctx.totalMinor, ctx.currency, ctx.lang)}`);
  return out;
}

/** The address and delivery option, or nothing. "Address", not "deliver to": a download's was given for its tax. */
function addressBlock(ctx: OrderMailContext): string[] {
  const t = mailStrings(ctx.lang);
  return [
    ...(ctx.address?.length ? [`${t.address}:`, ...ctx.address] : []),
    ...(ctx.shippingMethod ? [fillMail(t.deliveryOption, { option: ctx.shippingMethod })] : []),
  ];
}

export function htmlAddress(ctx: OrderMailContext): string[] {
  const lines = addressBlock(ctx);
  return lines.length > 0 ? [paragraphLines(lines)] : [];
}

export function textAddress(ctx: OrderMailContext): string[] {
  const lines = addressBlock(ctx);
  return lines.length > 0 ? ["", ...lines.map((l) => `  ${l}`)] : [];
}

function footer(ctx: OrderMailContext): string[] {
  const t = mailStrings(ctx.lang);
  return ctx.supportEmail
    ? [fillMail(t.orderQuestionsContact, { email: esc(ctx.supportEmail) })]
    : [t.orderQuestionsReply];
}

const signoff = (ctx: OrderMailContext) => fillMail(mailStrings(ctx.lang).signoff, { store: ctx.storeName });

export function orderConfirmation(ctx: OrderMailContext): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const ids = { id: ctx.orderNumber, store: ctx.storeName };
  const held = ctx.membership && {
    text: fillMail(t.membershipHeld, {
      tiers: ctx.membership.tiers.join(", "),
      store: ctx.storeName,
      email: ctx.membership.email,
    }),
    url: ctx.membership.accountUrl,
  };
  return {
    subject: fillMail(t.confirmSubject, ids),
    html: renderHtml({
      storeName: ctx.storeName,
      heading: t.confirmHeading,
      blocks: [
        paragraph(fillMail(t.confirmBody, ids)),
        htmlLines(ctx),
        htmlTotals(ctx),
        ...htmlAddress(ctx),
        ...(ctx.keysOwed ? [paragraph(t.keysOwed)] : []),
        ...(ctx.orderUrl ? [button(t.viewOrder, ctx.orderUrl)] : []),
        ...(held ? [paragraph(held.text), button(t.membershipHeldCta, held.url)] : []),
      ],
      footer: footer(ctx),
      lang: ctx.lang,
    }),
    text: renderText([
      t.confirmHeading,
      ``,
      fillMail(t.confirmBodyText, ids),
      ``,
      ...textLines(ctx),
      ``,
      ...textTotals(ctx),
      ...textAddress(ctx),
      ...(ctx.keysOwed ? [``, t.keysOwed] : []),
      ctx.orderUrl ? `` : null,
      ctx.orderUrl ? `${t.viewOrder}: ${ctx.orderUrl}` : null,
      ...(held ? [``, held.text, `${t.membershipHeldCta}: ${held.url}`] : []),
      ``,
      signoff(ctx),
    ]),
  };
}

export type ShippingNoticeInput = {
  order: OrderMailContext;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  /** Which lines shipped. A partial shipment must not imply the whole order did. */
  shipped: { title: string; quantity: number }[];
  /** True when some of the order is still to come. */
  partial: boolean;
  /** Its details changed after it was sent (D98), so it must not read as a second parcel. */
  correction?: boolean;
};

export function shippingNotice(input: ShippingNoticeInput): RenderedEmail {
  const { order } = input;
  const t = mailStrings(order.lang);
  const ids = { id: order.orderNumber, store: order.storeName };
  const what = input.correction ? t.shipUpdateHeading : input.partial ? t.shipHeadingPart : t.shipHeadingAll;
  const body = fillMail(input.correction ? t.shipUpdateBody : input.partial ? t.shipBodyPart : t.shipBodyAll, ids);

  const trackingBits = [
    input.carrier ? fillMail(t.carrier, { carrier: input.carrier }) : null,
    input.trackingNumber ? fillMail(t.tracking, { number: input.trackingNumber }) : null,
  ].filter(Boolean) as string[];

  return {
    subject: fillMail(input.correction ? t.shipUpdateSubject : t.shipSubject, ids),
    html: renderHtml({
      storeName: order.storeName,
      heading: what,
      blocks: [
        paragraph(body),
        lineTable(
          input.shipped.map((l) => ({ title: l.title, quantity: l.quantity, amount: "" })),
          t.qty,
        ),
        ...(trackingBits.length > 0 ? [paragraph(trackingBits.join(" · "))] : []),
        ...(input.trackingUrl ? [button(t.trackShipment, input.trackingUrl)] : []),
      ],
      footer: footer(order),
      lang: order.lang,
    }),
    text: renderText([
      what,
      ``,
      body,
      ``,
      ...input.shipped.map((l) => `  ${l.quantity} x ${l.title}`),
      trackingBits.length > 0 ? `` : null,
      ...trackingBits.map((b) => `  ${b}`),
      input.trackingUrl ? `` : null,
      input.trackingUrl ? `${t.trackShipment}: ${input.trackingUrl}` : null,
      ``,
      signoff(order),
    ]),
  };
}

export type RefundNoticeInput = {
  order: OrderMailContext;
  refundedMinor: number;
  /** What was returned. Empty for an order-level refund with no line detail. */
  lines: { title: string; quantity: number }[];
  /**
   * True only when Stripe took the refund. False for one the merchant sent
   * themselves and recorded, by whatever means.
   *
   * **Load-bearing wording, not a flag for styling.** Promising a shopper "it will appear on your original payment
   * method" in that case is a claim about a mechanism that was never invoked,
   * and it is the shopper who waits for something that is not coming.
   */
  settled: boolean;
  /** `manual`, `stripe`, `x402`, `external` — named explicitly, rails are peers. */
  rail: string;
};

export function refundNotice(input: RefundNoticeInput): RenderedEmail {
  const { order } = input;
  const t = mailStrings(order.lang);
  const amount = money(input.refundedMinor, order.currency, order.lang);
  const vars = { amount, id: order.orderNumber, store: order.storeName };

  const statusLine = fillMail(input.settled ? t.refundSettled : t.refundManual, vars);

  return {
    subject: fillMail(t.refundSubject, vars),
    html: renderHtml({
      storeName: order.storeName,
      heading: t.refundHeading,
      blocks: [
        paragraph(statusLine),
        ...(input.lines.length > 0
          ? [
              lineTable(
                input.lines.map((l) => ({ title: l.title, quantity: l.quantity, amount: "" })),
                t.qty,
              ),
            ]
          : []),
        totalsTable([totalRow(t.refunded, amount, true)]),
      ],
      footer: footer(order),
      lang: order.lang,
    }),
    text: renderText([
      t.refundHeading,
      ``,
      statusLine,
      input.lines.length > 0 ? `` : null,
      ...input.lines.map((l) => `  ${l.quantity} x ${l.title}`),
      ``,
      `  ${t.refunded}: ${amount}`,
      ``,
      signoff(order),
    ]),
  };
}

export type CancellationNoticeInput = {
  order: OrderMailContext;
  reason: string;
  /** Whether a refund accompanies the cancellation. */
  refundedMinor: number;
};

export function cancellationNotice(input: CancellationNoticeInput): RenderedEmail {
  const { order } = input;
  const t = mailStrings(order.lang);
  const ids = { id: order.orderNumber, store: order.storeName };
  const refunded =
    input.refundedMinor > 0
      ? fillMail(t.cancelRefunded, { amount: money(input.refundedMinor, order.currency, order.lang) })
      : t.cancelNotCharged;
  // The reason is the merchant's own words, shown as they wrote them.
  const reason = fillMail(t.cancelReason, { reason: input.reason });

  return {
    subject: fillMail(t.cancelSubject, ids),
    html: renderHtml({
      storeName: order.storeName,
      heading: t.cancelHeading,
      blocks: [paragraph(fillMail(t.cancelBody, ids)), paragraph(reason), paragraph(refunded)],
      footer: footer(order),
      lang: order.lang,
    }),
    text: renderText([
      t.cancelHeading,
      ``,
      fillMail(t.cancelBody, ids),
      reason,
      ``,
      refunded,
      ``,
      signoff(order),
    ]),
  };
}
