import type { OrderDispute } from "@/lib/api/orders";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";

/** A dispute's status, what it means and where its payment is, said the same on the order, the list and its own page (§20). */

const LABELS: Record<OrderDispute["state"], [string, "success" | "warning" | "error" | "neutral"]> = {
  needs_reply: ["Reply needed", "error"],
  waiting: ["Waiting for the bank", "warning"],
  open: ["Open", "warning"],
  won: ["Won", "success"],
  lost: ["Lost", "neutral"],
  closed: ["Closed", "neutral"],
};

export function DisputeBadge({ state }: { state: OrderDispute["state"] }) {
  const [label, tone] = LABELS[state];
  return <Badge variant={tone}>{label}</Badge>;
}

/** What it means and what to do, from Stripe's own guidance. It never says who is likely to win. */
export function disputeAdvice(d: Pick<OrderDispute, "state" | "appeal" | "inquiry">): string {
  switch (d.state) {
    case "needs_reply":
      if (d.appeal) {
        return "The bank turned down your reply. You can appeal, but appeals have fees you do not get back, and they can be more than the payment.";
      }
      return d.inquiry
        ? "The customer's bank is asking about this payment. No money has been taken. If nobody replies, it can turn into a dispute that is hard to win. A full refund can also settle it."
        : "Stripe has taken this money out of your balance while the bank decides. If you do not reply in time, you lose it. You can only reply once, so send everything together. You cannot refund this payment while the dispute is open.";
    case "waiting":
      return "Your reply was sent. The bank is deciding, which can take weeks.";
    case "won":
      return "The bank decided for you. The money stays yours.";
    case "lost":
      return "The bank gave the money back to the customer. Any Markii sales fee on it comes back to you.";
    case "closed":
      return "This was settled without becoming a chargeback. There is nothing to do.";
    default:
      return "Open the payment in Stripe to see where this stands.";
  }
}

export function DisputeInStripe({ dispute, primary = false }: { dispute: Pick<OrderDispute, "reply">; primary?: boolean }) {
  const { inMarkii, url } = dispute.reply;
  return (
    <ButtonLink href={url} variant={primary ? "primary" : "secondary"} {...(inMarkii ? {} : { target: "_blank", rel: "noreferrer noopener" })}>
      {inMarkii ? "Open your Stripe account" : "Open in Stripe"}
    </ButtonLink>
  );
}
