import "server-only";
import { and, eq, isNull, notExists, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import { customerAddresses, customerMemberships, customers, db, orders, type DbHandle } from "../db";

/**
 * Customers who bought without signing in (§18.3, D113).
 *
 * A guest order makes the store's `customers` row for its email address, so the
 * person shows up under Customers. The order keeps no `customerId`: that says who
 * was signed in, and shoppers are shown their orders by it. A guest's orders are
 * found by address instead.
 *
 * **Nothing here says the address is theirs.** It is what they typed, so only
 * `ensureCustomerForShopper` hands the row to an account, once the address is
 * confirmed, and marketing consent stays off.
 */

/** Makes the row a guest's order goes with, unless the store already knows the address. `since`: when they first ordered. */
export async function recordGuest(handle: DbHandle, siteId: number, email: string | null, since?: Date): Promise<void> {
  const address = email?.trim().toLowerCase();
  if (!address) return;
  await handle
    .insert(customers)
    .values({ siteId, email: address, ...(since ? { createdAt: since } : {}) })
    .onConflictDoNothing({ target: [customers.siteId, customers.email] });
}

/** Orders placed as a guest under a customer's address. Goes with a join or a filter that names the customer. */
export const guestOrderOf = () =>
  and(isNull(orders.customerId), eq(orders.siteId, customers.siteId), eq(sql`lower(${orders.email})`, sql`lower(${customers.email})`));

/**
 * The ids of every order that is this customer's, signed in or not. Two lookups
 * joined, never one `or`, which has Postgres read every order there is (D79).
 */
export function orderIdsOf(customerId: number) {
  return unionAll(
    db.select({ id: orders.id }).from(orders).where(eq(orders.customerId, customerId)),
    db.select({ id: orders.id }).from(customers).innerJoin(orders, guestOrderOf()).where(eq(customers.id, customerId)),
  );
}

/** To the millisecond, which is all that is left of a time once JavaScript has held it. */
const ms = (column: typeof orders.createdAt | typeof customers.createdAt) => sql<Date>`date_trunc('milliseconds', ${column})`;

/**
 * A guest order's address was corrected (D103), so the record its old address
 * made goes, if that order made it and nothing else has been kept on it since.
 * Otherwise every typing mistake would stay on the customer list.
 */
export async function forgetMistypedGuest(
  handle: DbHandle,
  input: { orderId: number; siteId: number; email: string },
): Promise<void> {
  const c = customers;
  await handle.delete(c).where(
    and(
      eq(c.siteId, input.siteId),
      eq(c.email, input.email.trim().toLowerCase()),
      // The order's own transaction made it, or an earlier correction did, so both have one time.
      eq(ms(c.createdAt), handle.select({ at: ms(orders.createdAt) }).from(orders).where(eq(orders.id, input.orderId))),
      isNull(c.authUserId),
      isNull(c.stripeCustomerId),
      isNull(c.firstName),
      isNull(c.lastName),
      isNull(c.phone),
      isNull(c.note),
      eq(c.acceptsMarketing, false),
      sql`${c.tags} = '[]'::jsonb`,
      notExists(handle.select({ id: orders.id }).from(orders).where(eq(orders.customerId, c.id))),
      notExists(handle.select({ id: orders.id }).from(orders).where(guestOrderOf())),
      notExists(handle.select({ id: customerMemberships.id }).from(customerMemberships).where(eq(customerMemberships.customerId, c.id))),
      notExists(handle.select({ id: customerAddresses.id }).from(customerAddresses).where(eq(customerAddresses.customerId, c.id))),
    ),
  );
}
