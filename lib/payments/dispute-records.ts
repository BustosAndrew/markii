import "server-only";

import { and, asc, count, desc, eq, inArray, isNull, lt, min, sql } from "drizzle-orm";
import {
  customerMemberships, customers, db, digitalAssets, disputes, downloadEvents, downloadGrants, emailDeliveries, fulfillments,
  licenceKeys, membershipTiers, orderLines, orders, refunds, type Dispute,
} from "../db";
import type { TemplateId } from "../email/templates";
import type { SaleRecords } from "./dispute-evidence";
import { subscriptionForPayment } from "./stripe-disputes";

/** Emails that show what the customer was told or given. A cart reminder or a password reset proves nothing. */
const EMAILS: Partial<Record<TemplateId, string>> = {
  order_confirmation: "receipt",
  shipping_notice: "shipping notice",
  refund_notice: "refund notice",
  digital_delivery: "download links",
  licence_keys: "licence keys",
};

const ROWS = 60;

/** What this store recorded about a disputed sale. The caller has checked the dispute is theirs. */
export async function saleRecords(
  d: Dispute,
  account: string | null,
  billing: SaleRecords["billing"],
): Promise<{ records: SaleRecords; sold: { shipped: boolean; digital: boolean } }> {
  const [order] = d.orderId ? await db.select().from(orders).where(eq(orders.id, d.orderId)).limit(1) : [];
  const subscription = order || !account ? null : await subscriptionForPayment(account, d.paymentReference);

  const m = customerMemberships;
  const forSale = order ? eq(m.orderId, order.id) : subscription ? eq(m.stripeSubscriptionId, subscription) : null;
  const [membership] = forSale
    ? await db
        .select({ customerId: m.customerId, tierName: membershipTiers.name, since: m.startsAt, renewalStoppedAt: m.renewalCanceledAt })
        .from(m)
        .innerJoin(membershipTiers, eq(membershipTiers.id, m.tierId))
        .where(forSale)
        .limit(1)
    : [];
  const customerId = order ? order.customerId : (membership?.customerId ?? null);

  const [[customer], lines, shipments, downloads, keys, emails, givenBack, earlier] = await Promise.all([
    customerId === null ? [] : db.select().from(customers).where(eq(customers.id, customerId)).limit(1),
    order ? db.select().from(orderLines).where(eq(orderLines.orderId, order.id)).orderBy(asc(orderLines.id)) : [],
    order
      ? db
          .select()
          .from(fulfillments)
          .where(and(eq(fulfillments.orderId, order.id), inArray(fulfillments.status, ["shipped", "delivered"])))
          .orderBy(asc(fulfillments.createdAt))
      : [],
    order
      ? db
          .select({ fileName: digitalAssets.fileName, at: downloadEvents.createdAt, ip: downloadEvents.ip, userAgent: downloadEvents.userAgent })
          .from(downloadEvents)
          .innerJoin(downloadGrants, eq(downloadGrants.id, downloadEvents.grantId))
          // A file deleted since was still downloaded, so this is not filtered on `hasFile`.
          .innerJoin(digitalAssets, eq(digitalAssets.id, downloadGrants.assetId))
          .where(eq(downloadGrants.orderId, order.id))
          .orderBy(desc(downloadEvents.createdAt))
          .limit(ROWS)
      : [],
    order
      ? db.select({ n: count(), at: min(licenceKeys.assignedAt) }).from(licenceKeys).where(eq(licenceKeys.orderId, order.id))
      : [],
    order
      ? db
          .select({ template: emailDeliveries.template, to: emailDeliveries.toEmail, at: emailDeliveries.createdAt })
          .from(emailDeliveries)
          .where(and(eq(emailDeliveries.orderId, order.id), eq(emailDeliveries.status, "sent"), inArray(emailDeliveries.template, Object.keys(EMAILS))))
          .orderBy(asc(emailDeliveries.createdAt))
          .limit(ROWS)
      : [],
    order
      ? db
          .select({ amountMinor: refunds.amountMinor, at: refunds.createdAt })
          .from(refunds)
          .where(eq(refunds.orderId, order.id))
          .orderBy(asc(refunds.createdAt))
      : [],
    earlierOrders(order),
  ]);
  const [grant] = order ? await db.select({ id: downloadGrants.id }).from(downloadGrants).where(eq(downloadGrants.orderId, order.id)).limit(1) : [];

  const digital = !order || Boolean(grant || membership || keys[0]?.n);
  return {
    sold: { digital, shipped: Boolean(order) && lines.some((l) => l.requiresShipping ?? !digital) },
    records: {
      order: order
        ? { number: order.number, placedAt: order.createdAt, totalMinor: order.amountCents, currency: order.currency, shippingAddress: order.shippingAddress }
        : null,
      billing,
      customer: {
        name: [customer?.firstName, customer?.lastName].filter(Boolean).join(" ") || null,
        email: order?.email ?? customer?.email ?? null,
      },
      lines,
      shipments: shipments.map((s) => ({ ...s, delivered: s.status === "delivered", at: s.createdAt })),
      downloads,
      licenceKeys: keys[0]?.n && keys[0].at ? { count: keys[0].n, at: keys[0].at } : null,
      emails: emails.filter((e) => e.to).map((e) => ({ what: EMAILS[e.template as TemplateId]!, to: e.to, at: e.at })),
      refunds: givenBack,
      earlierOrders: earlier,
      membership: membership ?? null,
    },
  };
}

/** What the same person had bought here before, by account or, for a guest, by email address. */
async function earlierOrders(order: typeof orders.$inferSelect | undefined): Promise<SaleRecords["earlierOrders"]> {
  if (!order?.siteId || (order.customerId === null && !order.email)) return null;
  const who =
    order.customerId === null
      ? and(isNull(orders.customerId), eq(sql`lower(${orders.email})`, order.email!.toLowerCase()))
      : eq(orders.customerId, order.customerId);
  const [row] = await db
    .select({ count: count(), first: min(orders.createdAt) })
    .from(orders)
    .where(
      and(
        eq(orders.siteId, order.siteId),
        who,
        eq(orders.provider, "stripe"),
        eq(orders.financialStatus, "paid"),
        lt(orders.createdAt, order.createdAt),
        sql`not exists (select 1 from ${disputes} where ${disputes.orderId} = ${orders.id})`,
      ),
    );
  return row?.count && row.first ? { count: row.count, first: row.first } : null;
}
