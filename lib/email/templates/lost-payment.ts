import { money, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

export type UnmatchedPayment = {
  storeName: string;
  paidMinor: number;
  expectedMinor: number;
  currency: string;
  customerEmail: string | null;
  paymentReference: string;
};

/** To the merchant: they were paid, and there is no order (D75). Markii's own mail, in English. */
export function unmatchedPaymentNotice(ctx: UnmatchedPayment): RenderedEmail {
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const heading = "A payment came in without an order";
  const lines = [
    `${ctx.customerEmail ?? "A customer"} paid ${money(ctx.paidMinor, ctx.currency)} on ${store}, but their checkout came to ${money(ctx.expectedMinor, ctx.currency)}. Because the two do not match, we did not create an order.`,
    "The money is in your Stripe account. Please check the payment there, then refund it or arrange the order with the customer yourself.",
    `Look for this payment in Stripe: ${ctx.paymentReference}`,
    ...(ctx.customerEmail ? ["Reply to this email to write to the customer."] : []),
  ];
  return {
    subject: `${heading}: ${store}`,
    html: renderHtml({ storeName: "Markii", heading, blocks: lines.map(paragraph) }),
    text: renderText([heading, "", ...lines]),
  };
}
