/**
 * What a dispute's status and reason mean to a merchant (§20, D76).
 *
 * Pure, so the email, the timeline and the order page say the same thing. Stripe
 * adds statuses and reasons over time, so an unknown one is shown as an open
 * dispute rather than guessed at.
 */

export type DisputeState = "needs_reply" | "waiting" | "won" | "lost" | "closed" | "open";

export function disputeState(status: string): DisputeState {
  if (status.endsWith("needs_response")) return "needs_reply";
  if (status.endsWith("under_review")) return "waiting";
  if (status === "won" || status === "lost") return status;
  if (status === "warning_closed" || status === "prevented") return "closed";
  return "open";
}

/** How the list groups them. `OVER_STATUSES` is `disputeIsOver` for a query; a unit test holds the two together. */
export const DISPUTE_GROUPS = ["needs_reply", "waiting", "over"] as const;
export type DisputeGroup = (typeof DISPUTE_GROUPS)[number];
export const OVER_STATUSES = ["won", "lost", "warning_closed", "prevented"];

export const disputeIsOver = (status: string) => ["won", "lost", "closed"].includes(disputeState(status));

/** A bank's question about a payment. No money has moved, unlike a chargeback. */
export const isInquiry = (status: string) => status.startsWith("warning_");
export const isAppeal = (status: string) => status.startsWith("appeal_");

/** Why a reply cannot be sent from Markii, or null when it can (D165). */
export type ReplyBlock = "waiting" | "over" | "appeal" | "network_fee" | "no_reply_taken" | "unknown";

export function replyBlock(d: { status: string; reason: string; evidenceDueAt: Date | null }): ReplyBlock | null {
  const state = disputeState(d.status);
  if (disputeIsOver(d.status)) return "over";
  if (state === "waiting") return "waiting";
  if (state === "open") return "unknown";
  if (isAppeal(d.status)) return "appeal";
  if (d.reason === "noncompliant") return "network_fee";
  return d.evidenceDueAt ? null : "no_reply_taken";
}

export const REPLY_BLOCKS: Record<ReplyBlock, string> = {
  waiting: "A reply was already sent. The bank is deciding, and nothing more can be added.",
  over: "This dispute is over.",
  appeal: "Appeals are made in Stripe, which charges a fee for one that you do not get back.",
  network_fee: "The card network charges a large fee to answer this kind of dispute, so it can only be answered in Stripe, which shows the fee first.",
  no_reply_taken: "The bank does not take a reply to this dispute.",
  unknown: "Open the payment in Stripe to see where this stands.",
};

const REASONS: Record<string, string> = {
  fraudulent: "The customer says they did not make this payment.",
  unrecognized: "The customer does not recognize this payment.",
  product_not_received: "The customer says they did not receive what they bought.",
  product_unacceptable: "The customer says what they got was faulty or not as described.",
  duplicate: "The customer says they were charged twice.",
  credit_not_processed: "The customer says they are owed a refund they did not get.",
  subscription_canceled: "The customer says they were charged after cancelling.",
  debit_not_authorized: "The customer says they did not allow this bank payment.",
  insufficient_funds: "The customer's bank account did not have enough money.",
  incorrect_account_details: "The bank account details were wrong.",
  bank_cannot_process: "The customer's bank could not process the payment.",
};

/** Null when the bank gave no reason worth repeating. */
export const disputeReason = (reason: string): string | null => REASONS[reason] ?? null;

/** Stripe's deadlines are to the minute, so the time and its zone are always said. */
export function deadlineWords(at: Date): string {
  const when = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(at);
  return `${when.replace(" at ", ", ")} UTC`;
}
