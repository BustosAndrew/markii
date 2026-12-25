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

export const disputeIsOver = (status: string) => ["won", "lost", "closed"].includes(disputeState(status));

/** A bank's question about a payment. No money has moved, unlike a chargeback. */
export const isInquiry = (status: string) => status.startsWith("warning_");
export const isAppeal = (status: string) => status.startsWith("appeal_");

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
