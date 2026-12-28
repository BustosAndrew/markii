import { and, eq, gt, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { checkoutSessions as s, type CheckoutSession } from "../db";

/** Marks a checkout whose payment was cancelled for a newer one. */
export const REPLACED = "replaced by a newer checkout";

/**
 * Checkouts that have made no order and still could. A card can be paid long after
 * its checkout closed, unless the payment was called off (D96); anything else only
 * while its checkout is open.
 */
export const couldStillBePaid = () =>
  or(
    and(eq(s.provider, "stripe"), ne(s.status, "completed"), isNotNull(s.paymentReference), isNull(s.paymentProblemAt), sql`${s.failureReason} is distinct from ${REPLACED}`),
    and(inArray(s.provider, ["x402", "free"]), inArray(s.status, ["requires_payment", "processing"]), gt(s.expiresAt, sql`now()`)),
  );

/** Checkouts whose frozen price includes this discount. */
export const pricedWith = (discountId: number) => sql`${s.appliedDiscounts} @> ${JSON.stringify([{ discountId }])}::jsonb`;

/** Its payment was on its way when last asked, and nothing has said how it ended. */
export const isPendingPayment = (c: Pick<CheckoutSession, "paymentPendingAt" | "status">) =>
  c.paymentPendingAt !== null && (c.status === "processing" || c.status === "expired");

/** The same, for a query. `expired` is one whose hold ran out while Stripe could not be asked. */
export const pendingPayments = (): SQL =>
  and(isNotNull(s.paymentPendingAt), inArray(s.status, ["processing", "expired"]))!;
