import { deadlineWords, isAppeal, isInquiry } from "../../payments/dispute-state";
import { button, money, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

export type DisputeNotice = {
  storeName: string | null;
  /** Null for a membership payment, which has no order. */
  orderNumber: number | null;
  amountMinor: number;
  currency: string;
  /** Stripe's own status; always one that is waiting for the merchant. */
  status: string;
  reason: string | null;
  replyBy: Date | null;
  livemode: boolean;
  /** What the button says, and where it goes: the reply in Markii, or Stripe when it can only be made there. */
  button: string;
  replyUrl: string;
  orderUrl: string | null;
};

/**
 * To the merchant: a customer disputed a payment (§20, D76). Markii's own mail, in English.
 *
 * What it says about money, refunds and replying once is Stripe's own guidance
 * (docs.stripe.com/disputes, read 2026-12-25). It makes no promise about winning.
 */
export function disputeNotice(ctx: DisputeNotice): RenderedEmail {
  const amount = money(ctx.amountMinor, ctx.currency);
  const store = ctx.storeName?.replace(/\s+/g, " ").trim().slice(0, 80);
  const what =
    (ctx.orderNumber ? `order #${ctx.orderNumber}` : "a membership") + (store ? ` on ${store}` : "");
  const by = ctx.replyBy ? deadlineWords(ctx.replyBy) : null;
  const once = "You can only reply once, so send everything together: proof of delivery, what was bought, and your messages with the customer.";

  const kind = isAppeal(ctx.status) ? "appeal" : isInquiry(ctx.status) ? "inquiry" : "chargeback";
  const { heading, lines } = {
    chargeback: {
      heading: `A customer disputed ${amount}`,
      lines: [
        `A customer asked their bank to take back ${amount} they paid for ${what}.${ctx.reason ? ` ${ctx.reason}` : ""}`,
        "Stripe has taken the money out of your balance while the bank decides, and may charge a dispute fee.",
        by
          ? `Reply by ${by}. If you do not, you lose the dispute and the money.`
          : "Open the payment in Stripe to see whether the bank accepts a reply, and by when.",
        once,
        "You cannot refund this payment while the dispute is open.",
      ],
    },
    inquiry: {
      heading: `A customer's bank is asking about ${amount}`,
      lines: [
        `A customer's bank wants to know more about ${amount} paid for ${what}.${ctx.reason ? ` ${ctx.reason}` : ""}`,
        "No money has been taken. If nobody replies, this can turn into a dispute that is hard to win.",
        by ? `Reply by ${by}.` : "Reply in Stripe as soon as you can.",
        "Refunding the payment in full can also settle it. A partial refund does not.",
      ],
    },
    appeal: {
      heading: `The bank turned down your reply about ${amount}`,
      lines: [
        `The dispute about ${amount} paid for ${what} did not go your way.`,
        by ? `You can appeal in Stripe until ${by}.` : "You may be able to appeal in Stripe.",
        "Appeals have fees that you do not get back, and they can be more than the payment. Check them in Stripe first.",
      ],
    },
  }[kind];

  const blocks = ctx.livemode ? lines : ["This was a test payment. No real money is involved.", ...lines];
  const label = ctx.button;
  const after = [
    ...(ctx.orderUrl ? [`See the order: ${ctx.orderUrl}`] : []),
    "Answering this email does not reply to the bank.",
  ];
  return {
    subject: `${heading}${by && kind !== "appeal" ? `: reply by ${by.split(",")[0]}` : ""}`,
    html: renderHtml({
      storeName: "Markii",
      heading,
      blocks: [...blocks.map(paragraph), button(label, ctx.replyUrl), ...after.map(paragraph)],
    }),
    text: renderText([heading, "", ...blocks, "", `${label}: ${ctx.replyUrl}`, "", ...after]),
  };
}
