import { and, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { checkoutSessions as s } from "../db";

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
