import { button, money, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

export type RefundAlert = {
  /** `outside`: made in Stripe and not recorded here. `failed`: Stripe could not deliver one that is. */
  kind: "outside" | "failed";
  storeName: string;
  orderNumber: number;
  amountMinor: number;
  currency: string;
  /** Stripe's reason a refund failed, in words. */
  reason: string | null;
  livemode: boolean;
  orderUrl: string;
};

/** To the merchant: a refund needs something from them (D84). Markii's own mail, in English. */
export function refundAlert(ctx: RefundAlert): RenderedEmail {
  const amount = money(ctx.amountMinor, ctx.currency);
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const order = `order #${ctx.orderNumber} on ${store}`;
  const { heading, lines } = {
    outside: {
      heading: `Record a ${amount} refund`,
      lines: [
        `${amount} was refunded in Stripe for ${order}. Markii did not make this refund and cannot tell which items it was for.`,
        "Until you record it on the order, your sales totals and stock stay as they were, and the customer keeps any downloads or membership.",
        "Open the order, choose Refund, and pick “Manual — I returned the money”. That records the refund and sends no more money.",
      ],
    },
    failed: {
      heading: `A ${amount} refund did not go through`,
      lines: [
        `Stripe could not complete the ${amount} refund for ${order}, so the customer does not have the money.${ctx.reason ? ` Stripe's reason: ${ctx.reason}.` : ""}`,
        "Stripe puts the money back in your balance. Please arrange another way to pay the customer.",
        "Markii still shows the order as refunded. Any stock it returned and any access it ended stay that way.",
      ],
    },
  }[ctx.kind];
  const blocks = ctx.livemode ? lines : ["This was a test payment. No real money is involved.", ...lines];
  return {
    subject: `${heading}: ${order}`,
    html: renderHtml({ storeName: "Markii", heading, blocks: [...blocks.map(paragraph), button("Open the order", ctx.orderUrl)] }),
    text: renderText([heading, "", ...blocks, "", `Open the order: ${ctx.orderUrl}`]),
  };
}
