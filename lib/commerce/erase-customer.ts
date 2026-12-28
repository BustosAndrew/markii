import "server-only";
import { and, asc, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { ActionContext } from "../actions/types";
import { ApiError } from "../api";
import {
  actionInvocations,
  carts,
  checkoutSessions,
  customers,
  disputes,
  downloadEvents,
  downloadGrants,
  emailDeliveries,
  orderEvents,
  orderLines,
  orders,
  owedLicenceKeys,
} from "../db";
import { TEMPLATE_IDS } from "../email/templates";
import { disputeIsOver } from "../payments/dispute-state";
import { unitsToShip } from "./fulfillment";
import { endRenewals } from "./membership-renewals";

/**
 * Removes one person's details from one store (§18.3, D100).
 *
 * Deleting the `customers` row alone left their email, name, phone and address
 * on past orders, in the order timeline and the email log, on carts and
 * checkouts, and beside each download. **Any new column that holds a shopper's
 * details is cleared here too.**
 *
 * What stays is the sale: items, money, dates, the payment reference, and the
 * country and state, which the merchant's tax was worked out from. So do the
 * lists of addresses never to email or accept (`email_suppressions`,
 * `form_blocklist`): forgetting those would undo what the person asked for.
 */

export type Erased = {
  /** Null when there was no customer record, only guest orders. */
  customerId: number | null;
  renewalsEnded: number;
  /** Past orders that are theirs, whether or not they were changed. */
  orders: number;
  orderDetails: "removed" | "kept";
};

const WAITING = {
  to_send: "still has items to send",
  keys_owed: "is still owed licence keys",
  dispute: "has an open dispute",
} as const;

/** How many orders a refusal names. */
const NAMED = 5;

/** Any email address, inside plain text or JSON. */
const ANY_ADDRESS = String.raw`[^\s<>"'(),;:\\]+@[[:alnum:]-]+(\.[[:alnum:]-]+)+`;

/** These addresses and no others, whatever their case. */
const exactly = (emails: string[]) =>
  `(?<![[:alnum:]._+-])(${emails.map((e) => e.replace(/[^a-z0-9]/gi, "\\$&")).join("|")})(?!\\.?[[:alnum:]_-])`;

const cleared = (text: SQL, pattern: string, flags: string) => sql`regexp_replace(${text}, ${pattern}, 'the customer', ${flags})`;

/** Orders that cannot lose their details yet, because somebody still has to reach the customer. */
async function stillWaiting(ctx: ActionContext, live: { id: number; toShip: boolean }[]) {
  const ids = live.map((o) => o.id);
  if (ids.length === 0) return [];
  const shipping = live.filter((o) => o.toShip).map((o) => o.id);
  const lines = shipping.length ? await ctx.db.select().from(orderLines).where(inArray(orderLines.orderId, shipping)) : [];
  const owed = await ctx.db.selectDistinct({ id: owedLicenceKeys.orderId }).from(owedLicenceKeys).where(inArray(owedLicenceKeys.orderId, ids));
  const disputed = await ctx.db.select({ id: disputes.orderId, status: disputes.status }).from(disputes).where(inArray(disputes.orderId, ids));

  const toSend = new Set(lines.filter((l) => unitsToShip(l) > 0).map((l) => l.orderId));
  return ids.flatMap((orderId): { orderId: number; why: keyof typeof WAITING }[] =>
    toSend.has(orderId)
      ? [{ orderId, why: "to_send" }]
      : owed.some((o) => o.id === orderId)
        ? [{ orderId, why: "keys_owed" }]
        : disputed.some((d) => d.id === orderId && !disputeIsOver(d.status))
          ? [{ orderId, why: "dispute" }]
          : [],
  );
}

/**
 * `email` and `customer` are the same person: the customer record's own address,
 * or a guest's. `orderId` is the order it was asked from, which may carry
 * neither. The caller has checked that all of it is in `siteId`.
 */
export async function eraseCustomerDetails(
  ctx: ActionContext,
  who: { orgId: string; siteId: number; customerId: number | null; email: string | null; orderId?: number },
  keepOrderDetails: boolean,
): Promise<Erased> {
  const { orgId, siteId, customerId } = who;
  const email = who.email?.trim().toLowerCase() || null;

  /** Theirs by account or by address, wherever a row has both. */
  const theirs = (t: typeof orders | typeof carts | typeof checkoutSessions) =>
    or(
      customerId === null ? undefined : eq(t.customerId, customerId),
      email === null ? undefined : eq(sql`lower(${t.email})`, email),
      t === orders && who.orderId !== undefined ? eq(orders.id, who.orderId) : undefined,
      // Never "everything" when nothing identifies them.
      sql`false`,
    );

  const past = await ctx.db
    .select({ id: orders.id, number: orders.number, email: orders.email, status: orders.status, cancelledAt: orders.cancelledAt, fulfillment: orders.fulfillmentStatus })
    .from(orders)
    .where(and(eq(orders.siteId, siteId), theirs(orders)))
    .orderBy(asc(orders.id))
    .for("update");
  const orderIds = past.map((o) => o.id);

  const s = checkoutSessions;
  const [open] = await ctx.db
    .select({ until: s.expiresAt, onItsWay: s.paymentPendingAt })
    .from(s)
    .where(and(eq(s.siteId, siteId), theirs(s), inArray(s.status, ["requires_payment", "processing"]), gt(s.expiresAt, sql`now()`)))
    .orderBy(sql`${s.expiresAt} desc`)
    .limit(1);
  if (open?.onItsWay) {
    throw new ApiError(
      "CONFLICT",
      409,
      "This customer's bank is still sending a payment, so nothing was removed. Try again once it arrives or fails, which can take a few days.",
      { reason: "payment_on_its_way" },
    );
  }
  if (open) {
    const minutes = Math.max(1, Math.ceil((open.until.getTime() - Date.now()) / 60_000));
    throw new ApiError(
      "CONFLICT",
      409,
      `This customer is checking out right now, so nothing was removed. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      { reason: "checking_out" },
    );
  }

  if (!keepOrderDetails) {
    const waiting = await stillWaiting(
      ctx,
      past
        .filter((o) => o.status === "success" && !o.cancelledAt)
        .map((o) => ({ id: o.id, toShip: o.fulfillment === "unfulfilled" || o.fulfillment === "partially_fulfilled" })),
    );
    if (waiting.length > 0) {
      const named = waiting.slice(0, NAMED).map((w) => `Order #${past.find((o) => o.id === w.orderId)!.number} ${WAITING[w.why]}.`).join(" ");
      const more = waiting.length > NAMED ? ` ${waiting.length - NAMED} more are waiting too.` : "";
      throw new ApiError(
        "CONFLICT",
        409,
        `The details on this customer's orders are still needed, so nothing was removed. ${named}${more}`,
        { reason: "details_still_needed", waiting: waiting.slice(0, NAMED), waitingCount: waiting.length },
      );
    }
  }

  /** Before any delete: memberships go with the record, and the subscription ids with them. Stripe cannot be rolled back, so every refusal is above. */
  const { renewalsEnded } = customerId === null ? { renewalsEnded: 0 } : await endRenewals(orgId, { customerId }, ctx);

  const now = new Date();
  const inOrders = (column: PgColumn) => (orderIds.length ? inArray(column, orderIds) : sql`false`);

  await ctx.db
    .update(checkoutSessions)
    .set({ email: null, shippingAddress: null })
    .where(and(eq(s.siteId, siteId), or(theirs(s), inOrders(s.orderId))));
  await ctx.db
    .update(carts)
    .set({
      email: null,
      shippingAddress: null,
      // Worked out from the address, and priced again without it.
      taxCalculationId: null,
      taxCalculationFingerprint: null,
      taxCalculationExpiresAt: null,
      taxCalculationResult: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(carts.siteId, siteId),
        or(
          theirs(carts),
          // A cart keeps the address it was bought with, which the merchant may have corrected since (D103).
          inArray(carts.id, ctx.db.select({ id: s.cartId }).from(s).where(and(eq(s.siteId, siteId), inOrders(s.orderId)))),
        ),
      ),
    );

  if (orderIds.length > 0) {
    const grants = ctx.db.select({ id: downloadGrants.id }).from(downloadGrants).where(inArray(downloadGrants.orderId, orderIds));
    await ctx.db.update(downloadEvents).set({ ip: null, userAgent: null }).where(inArray(downloadEvents.grantId, grants));
    await ctx.db.update(downloadGrants).set({ email: null }).where(inArray(downloadGrants.orderId, orderIds));
  }

  /** An email with no order names no store, so it is matched by address across the account. */
  await ctx.db
    .update(emailDeliveries)
    .set({ toEmail: "", reason: cleared(sql`${emailDeliveries.reason}`, ANY_ADDRESS, "g") as never })
    .where(
      and(
        eq(emailDeliveries.orgId, orgId),
        or(
          email === null ? undefined : and(isNull(emailDeliveries.orderId), eq(sql`lower(${emailDeliveries.toEmail})`, email)),
          keepOrderDetails ? undefined : inOrders(emailDeliveries.orderId),
          sql`false`,
        ),
      ),
    );

  if (!keepOrderDetails && orderIds.length > 0) {
    await clearOrders(ctx, orgId, orderIds, [...new Set([email, ...past.map((o) => o.email?.trim().toLowerCase())].filter((e): e is string => Boolean(e)))]);
  }

  if (customerId !== null) {
    // `orders.customerId` is ON DELETE SET NULL, so the orders themselves survive.
    await ctx.db.delete(customers).where(eq(customers.id, customerId));
    ctx.recordDiff({ entity: "customer", entityId: String(customerId), path: "erased", before: true, after: null });
  }
  return { customerId, renewalsEnded, orders: orderIds.length, orderDetails: keepOrderDetails ? "kept" : "removed" };
}

async function clearOrders(ctx: ActionContext, orgId: string, orderIds: number[], emails: string[]): Promise<void> {
  await ctx.db
    .update(orders)
    .set({
      email: null,
      agentUserAgent: "",
      shippingAddress: sql`case when ${orders.shippingAddress} is null then null else jsonb_build_object(
        'line1', '', 'city', '', 'country', ${orders.shippingAddress} -> 'country', 'province', ${orders.shippingAddress} -> 'province') end`,
    })
    .where(inArray(orders.id, orderIds));

  /**
   * Emails to the customer, whoever they went to: a receipt can be sent again to
   * another address. Emails to the merchant are on the same timeline and keep theirs.
   */
  const e = orderEvents;
  const template = sql`${e.data} ->> 'template'`;
  /** What the orders were under before a correction. Read first, because the update below removes it. */
  const earlier = await ctx.db
    .selectDistinct({ email: sql<string>`lower(${e.data} ->> 'previousEmail')` })
    .from(e)
    .where(and(inArray(e.orderId, orderIds), sql`${e.data} ->> 'previousEmail' is not null`));
  const toCustomer = or(
    inArray(template, [...TEMPLATE_IDS]),
    sql`${e.data} ?| array['membershipHeldFor', 'previousEmail']`,
    and(inArray(e.type, ["email_sent", "email_failed"]), sql`${template} is null`),
  );
  await ctx.db
    .update(e)
    .set({
      message: cleared(sql`${e.message}`, ANY_ADDRESS, "g") as never,
      data: sql`${cleared(sql`${e.data}::text`, ANY_ADDRESS, "g")}::jsonb - 'to' - 'membershipHeldFor' - 'previousEmail'`,
    })
    .where(and(inArray(e.orderId, orderIds), toCustomer));

  const everyAddress = [...new Set([...emails, ...earlier.map((r) => r.email)])];
  if (everyAddress.length > 0) {
    const theirs = exactly(everyAddress);
    // The merchant's own notes, which cannot be edited: only this person's address comes out.
    await ctx.db
      .update(e)
      .set({ message: cleared(sql`${e.message}`, theirs, "gi") as never })
      .where(and(inArray(e.orderId, orderIds), sql`${template} is null`, sql`${e.message} ~* ${theirs}`));
  }
  if (emails.length > 0) {
    const theirs = exactly(emails);
    const a = actionInvocations;
    const without = (column: typeof a.input | typeof a.result | typeof a.diff) =>
      sql`${cleared(sql`${column}::text`, theirs, "gi")}::jsonb`;
    await ctx.db
      .update(a)
      .set({ input: without(a.input), result: without(a.result), diff: without(a.diff) } as never)
      .where(
        and(eq(a.orgId, orgId), sql`${a.actionId} like 'orders.%'`, sql`concat(${a.input}, ${a.result}, ${a.diff}) ~* ${theirs}`),
      );
  }
  /** Where a receipt was sent again to. Kept out of new rows by the action itself. */
  const a = actionInvocations;
  await ctx.db
    .update(a)
    .set({ input: sql`${a.input} - 'to'`, result: sql`case when jsonb_typeof(${a.result}) = 'object' then ${a.result} - 'to' else ${a.result} end` } as never)
    .where(
      and(eq(a.orgId, orgId), eq(a.actionId, "orders.resendConfirmation"), inArray(sql`${a.input} ->> 'orderId'`, orderIds.map(String))),
    );

  await ctx.db.insert(e).values(
    orderIds.map((orderId) => ({
      orderId,
      type: "note" as const,
      message: "The customer's details were removed from this order.",
      data: { customerErased: true },
      visibility: "internal" as const,
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
      actorLabel: `${ctx.actor.type}:${ctx.actor.id}`,
      invocationId: ctx.invocationId,
    })),
  );
  for (const id of orderIds) {
    ctx.recordDiff({ entity: "order", entityId: String(id), path: "customerDetails", before: true, after: null });
  }
}
