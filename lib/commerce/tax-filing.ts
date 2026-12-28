import "server-only";

import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";
import { checkoutSessions, db, orderEvents, orderLines, orders, organizations, refundLines, refunds, sites } from "../db";
import { sendPlatformMail } from "../email";
import { taxNotRecorded } from "../email/templates/tax-not-recorded";
import { paymentAccount } from "../payments/accounts";
import { createTaxReversal, createTaxTransaction, filedSale, type StripeTaxFailure } from "../payments/stripe-tax";
import { consumeRateLimit } from "../rate-limit-store";
import { reversalParts } from "./tax-lines";

/**
 * Sales and refunds on the merchant's Stripe Tax reports (§18.6, D121).
 *
 * The tax a shopper paid is worked out before they pay; it is on the merchant's
 * report only once a sale is recorded as a tax transaction, after they have. That
 * call was made once, and a sale whose call failed was missing for good.
 *
 * Both functions read everything from the order, so checkout, a refund and the
 * hourly retry all do the same thing. **Asking twice is safe**: Stripe allows one
 * transaction per calculation and one per reference, and names the one it has.
 */

type Outcome =
  | { ok: true }
  /** Nothing to record, already recorded, or a refund whose sale is not recorded yet. */
  | { ok: null }
  | StripeTaxFailure;

const NOTHING: Outcome = { ok: null };
const NOT_CONNECTED: StripeTaxFailure = {
  ok: false,
  code: "configuration_required",
  reason: "The Stripe account this was paid on is not connected to Markii.",
};

/** `attempt` marks a later try, so Stripe looks again instead of repeating its first answer. */
type Try = { attempt?: string };

export async function recordSaleTax(orderId: number, { attempt }: Try = {}): Promise<Outcome> {
  const [sale] = await db
    .select({
      orgId: sites.orgId,
      stripeAccountId: orders.stripeAccountId,
      transactionId: orders.taxTransactionId,
      calculationId: checkoutSessions.taxCalculationId,
    })
    .from(orders)
    .innerJoin(sites, eq(sites.id, orders.siteId))
    .innerJoin(checkoutSessions, eq(checkoutSessions.orderId, orders.id))
    .where(eq(orders.id, orderId))
    .limit(1);
  // Manual rates, no tax, and anything Stripe was never asked about have nothing to record.
  if (!sale?.calculationId || sale.transactionId) return NOTHING;

  const accountId = await paymentAccount(sale.orgId, sale.stripeAccountId);
  if (!accountId) return NOT_CONNECTED;

  const created = await createTaxTransaction({
    accountId,
    calculationId: sale.calculationId,
    reference: `markii_order_${orderId}`,
    attempt,
  });
  if (!created.ok) return created;
  await db.update(orders).set({ taxTransactionId: created.transactionId }).where(eq(orders.id, orderId));
  return { ok: true };
}

export async function reverseRefundTax(refundId: number, { attempt }: Try = {}): Promise<Outcome> {
  const [row] = await db
    .select({ refund: refunds, order: orders, orgId: sites.orgId })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .innerJoin(sites, eq(sites.id, orders.siteId))
    .where(eq(refunds.id, refundId))
    .limit(1);
  if (!row?.order.taxTransactionId || row.refund.taxReversalId) return NOTHING;
  const { refund, order } = row;
  const transactionId = order.taxTransactionId!;

  const accountId = await paymentAccount(row.orgId, order.stripeAccountId);
  if (!accountId) return NOT_CONNECTED;

  const [earlier] = await db
    .select({ count: sql<number>`count(*)::int`, shippingMinor: sql<number>`coalesce(sum(${refunds.shippingMinor}), 0)::int` })
    .from(refunds)
    .where(and(eq(refunds.orderId, order.id), lt(refunds.id, refund.id)));
  /**
   * `full` only when this one refund returned the whole order: Stripe refuses it
   * once any partial reversal exists. Otherwise the filed lines this refund took
   * back, so what is un-filed matches what was returned line by line.
   */
  const whole = earlier.count === 0 && refund.amountMinor >= order.amountCents;
  let parts = null;
  if (!whole) {
    const lines = await refundedLines(order.id, refund.id);
    if (lines) {
      const filed = await filedSale(accountId, transactionId);
      if (!filed.ok && !filed.refused) return filed;
      parts =
        filed.ok && filed.sale
          ? reversalParts({
              filed: filed.sale,
              lines,
              shippingMinor: refund.shippingMinor,
              shippingAlreadyRefundedMinor: earlier.shippingMinor,
              // Tax inside the prices is not a separate amount on the order.
              inclusive: order.taxMinor === 0,
            })
          : null;
    }
  }

  const reverse = (byLine: typeof parts) =>
    createTaxReversal({
      accountId,
      transactionId,
      reference: `markii_refund_${refund.id}`,
      mode: whole ? "full" : "partial",
      parts: byLine,
      amountMinor: refund.amountMinor,
      attempt,
    });
  let reversal = await reverse(parts);
  /**
   * An earlier refund reversed as a flat amount leaves less on a line than its own
   * share, and Stripe refuses to go below zero. The flat amount still fits, and a
   * rough split beats tax left filed on returned money. Not when Stripe could not
   * be reached: the exact split is then still there to try later.
   */
  if (!reversal.ok && reversal.refused && parts) reversal = await reverse(null);
  if (!reversal.ok) return reversal;
  await db.update(refunds).set({ taxReversalId: reversal.reversalId }).where(eq(refunds.id, refund.id));
  return { ok: true };
}

/**
 * What a refund took back, line by line, with the names Stripe Tax has for each.
 * Null when they are not known: orders placed before 2026-12-23 did not keep them.
 *
 * `writeOrderLines` writes one row per snapshot line, in order.
 */
async function refundedLines(orderId: number, refundId: number) {
  const [session] = await db
    .select({ snapshot: checkoutSessions.lineSnapshot })
    .from(checkoutSessions)
    .where(eq(checkoutSessions.orderId, orderId))
    .limit(1);
  const snapshot = session?.snapshot ?? [];
  const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).orderBy(asc(orderLines.id));
  if (snapshot.length !== lines.length || snapshot.some((l) => !l.taxReferences?.length)) return null;

  const returned = await db
    .select({ refundId: refundLines.refundId, lineId: refundLines.orderLineId, quantity: refundLines.quantity, taxMinor: refundLines.taxMinor })
    .from(refundLines)
    .innerJoin(refunds, eq(refunds.id, refundLines.refundId))
    .where(eq(refunds.orderId, orderId));
  return returned
    .filter((r) => r.refundId === refundId)
    .map((r) => {
      const i = lines.findIndex((l) => l.id === r.lineId);
      return {
        references: snapshot[i].taxReferences!,
        quantity: lines[i].quantity,
        alreadyRefunded: returned.reduce((n, o) => n + (o.lineId === r.lineId && o.refundId < refundId ? o.quantity : 0), 0),
        units: r.quantity,
        taxMinor: r.taxMinor,
      };
    });
}

/** Right after a sale or a refund. Never throws: the money has moved, and the hourly job tries again. */
export async function fileTaxNow(kind: "sale" | "refund", id: number): Promise<void> {
  try {
    const done = await (kind === "sale" ? recordSaleTax(id) : reverseRefundTax(id));
    if (done.ok === false) console.error(`[tax] ${kind} ${id} is not on the Stripe Tax report yet: ${done.reason}`);
  } catch (e) {
    console.error(`[tax] ${kind} ${id} is not on the Stripe Tax report yet`, e);
  }
}

// ---------------------------------------------------------------------------
// The hourly retry
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Longer than a checkout can still be recording its own. */
const LEAVE_ALONE_MS = 15 * MINUTE_MS;
/** Stripe keeps a calculation for 90 days. After that the sale cannot be recorded at all. */
const GIVE_UP_AFTER_MS = 89 * DAY_MS;
/** By now it is not a hiccup. */
const TELL_AFTER_MS = DAY_MS;
const RUN_BUDGET_MS = 200_000;
const PER_ORG = 200;
/** This many in a row is the account, not the sale. The rest of that account waits. */
const ACCOUNT_DOWN_AFTER = 5;
/** And this many in a row, on any account, is Stripe. */
const STRIPE_DOWN_AFTER = 5;

export type TaxRetries = { due: number; recorded: number; failed: number; told: number; problems: string[] };

type Pending = { kind: "sale" | "refund"; id: number; orderId: number; orderNumber: number; at: string };
type Failed = Pending & { reason: string; code: StripeTaxFailure["code"] };

/** Every sale and refund that should be on a Stripe Tax report and is not. */
const pendingRows = (now: Date) => {
  const at = (ms: number) => sql`${new Date(now.getTime() - ms).toISOString()}::timestamptz`;
  return sql`
    select 'sale' as kind, o.id, o.id as order_id, o.number as order_number, s.org_id, o.created_at as at
    from orders o
    join checkout_sessions c on c.order_id = o.id and c.tax_calculation_id is not null
    join sites s on s.id = o.site_id
    where o.tax_transaction_id is null and o.status = 'success'
      -- Given back whole before it was ever recorded: the report is right without either.
      and o.financial_status <> 'refunded'
      and o.created_at > ${at(GIVE_UP_AFTER_MS)} and o.created_at <= ${at(LEAVE_ALONE_MS)}
    union all
    select 'refund', r.id, o.id, o.number, s.org_id, r.created_at
    from refunds r
    join orders o on o.id = r.order_id and o.tax_transaction_id is not null
    join sites s on s.id = o.site_id
    where r.tax_reversal_id is null
      and r.created_at > ${at(GIVE_UP_AFTER_MS)} and r.created_at <= ${at(LEAVE_ALONE_MS)}
      -- An order brought in from another deployment was recorded there, and brings no checkout.
      and exists (select 1 from checkout_sessions c where c.order_id = o.id and c.tax_calculation_id is not null)`;
};

const markerOf = (p: Pick<Pending, "kind" | "id">) => `${p.kind}:${p.id}`;
const told = sql`exists (select 1 from order_events e where e.order_id = p.order_id and e.data ->> 'taxAlert' = p.kind || ':' || p.id)`;

export async function retryTaxFilings(
  now: Date = new Date(),
  opts: {
    onlyOrgId?: string;
    record?: typeof recordSaleTax;
    reverse?: typeof reverseRefundTax;
    tell?: typeof sendPlatformMail;
    budgetMs?: number;
  } = {},
): Promise<TaxRetries> {
  const result: TaxRetries = { due: 0, recorded: 0, failed: 0, told: 0, problems: [] };
  if (!process.env.STRIPE_SECRET_KEY && !opts.record) return result;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const attempt = now.getTime().toString(36);

  // Account by account, so one that is disconnected cannot keep the others waiting (D102).
  const orgs = await db.execute<{ orgId: string; count: number }>(sql`
    select p.org_id as "orgId", count(*)::int as count from (${pendingRows(now)}) p
    ${opts.onlyOrgId ? sql`where p.org_id = ${opts.onlyOrgId}` : sql``}
    group by p.org_id order by random()`);
  result.due = orgs.reduce((n, o) => n + o.count, 0);

  let unreachable = 0;
  for (const { orgId } of orgs) {
    // In no fixed order: a few that can never be recorded must not stand in front of the rest.
    const pending = await db.execute<Pending>(sql`
      select p.kind, p.id, p.order_id as "orderId", p.order_number as "orderNumber", p.at from (${pendingRows(now)}) p
      where p.org_id = ${orgId} order by random() limit ${PER_ORG}`);
    const failures: Failed[] = [];
    let inARow = 0;
    for (const p of pending) {
      if (Date.now() >= stopAt) {
        result.problems.push("Ran out of time before trying every sale and refund.");
        return result;
      }
      // Every hour on the first day, then once a day.
      const windowMs = now.getTime() - new Date(p.at).getTime() < DAY_MS ? HOUR_MS : DAY_MS;
      if (!(await consumeRateLimit(`tax-filing:${markerOf(p)}`, { limit: 1, windowMs }, now)).allowed) continue;

      let done: Outcome;
      try {
        done = await (p.kind === "sale" ? (opts.record ?? recordSaleTax) : (opts.reverse ?? reverseRefundTax))(p.id, { attempt });
      } catch (e) {
        console.error(`[tax] ${p.kind} ${p.id}`, e);
        done = { ok: false, code: "unavailable", reason: e instanceof Error ? e.message : String(e) };
      }
      if (done.ok === null) continue;
      if (done.ok) {
        result.recorded++;
        inARow = 0;
        unreachable = 0;
        await noteRecorded(p);
        continue;
      }
      result.failed++;
      failures.push({ ...p, reason: done.reason, code: done.code });
      unreachable = done.refused || done.code === "configuration_required" ? 0 : unreachable + 1;
      if (++inARow >= ACCOUNT_DOWN_AFTER || unreachable >= STRIPE_DOWN_AFTER) break;
    }
    if (failures.length > 0) {
      try {
        await tellMerchant(orgId, failures, inARow >= ACCOUNT_DOWN_AFTER, now, opts.tell ?? sendPlatformMail, result);
      } catch (e) {
        result.problems.push(`Organization ${orgId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (unreachable >= STRIPE_DOWN_AFTER) {
      result.problems.push(`Stopped after Stripe did not answer ${STRIPE_DOWN_AFTER} times in a row.`);
      break;
    }
  }
  return result;
}

const note = (p: Pick<Pending, "kind" | "orderId">, message: string, data: Record<string, unknown>) => ({
  orderId: p.orderId,
  type: "note" as const,
  message,
  data,
  visibility: "internal" as const,
  actorType: "system" as const,
  actorLabel: "Markii",
});

/** Only where the merchant was told it was missing. */
async function noteRecorded(p: Pending): Promise<void> {
  const [alert] = await db
    .select({ id: orderEvents.id })
    .from(orderEvents)
    .where(and(eq(orderEvents.orderId, p.orderId), sql`${orderEvents.data} ->> 'taxAlert' = ${markerOf(p)}`))
    .limit(1);
  if (!alert) return;
  await db.insert(orderEvents).values(
    note(p, `This ${p.kind} is now on your Stripe Tax report. There is nothing left to do.`, { taxRecorded: markerOf(p) }),
  );
}

/** At most one email a day for the account, and each sale or refund is told about once. */
async function tellMerchant(
  orgId: string,
  failures: Failed[],
  everythingFailed: boolean,
  now: Date,
  send: typeof sendPlatformMail,
  result: TaxRetries,
): Promise<void> {
  const old = failures.filter((f) => now.getTime() - new Date(f.at).getTime() >= TELL_AFTER_MS);
  if (old.length === 0) return;
  // When the account itself is the trouble, all of what it is missing, not only the few that were tried.
  const missing = await db.execute<Pending>(sql`
    select p.kind, p.id, p.order_id as "orderId", p.order_number as "orderNumber", p.at from (${pendingRows(now)}) p
    where p.org_id = ${orgId} and not ${told}
      and p.at <= ${new Date(now.getTime() - TELL_AFTER_MS).toISOString()}::timestamptz
      ${everythingFailed ? sql`` : sql`and p.kind || ':' || p.id in (${sql.join(old.map((f) => sql`${markerOf(f)}`), sql`, `)})`}
    order by p.at limit 1000`);
  if (missing.length === 0) return;

  const [org] = await db
    .select({ billingEmail: organizations.billingEmail })
    .from(organizations)
    .where(and(eq(organizations.id, orgId), isNull(organizations.suspendedAt), isNull(organizations.closedAt)))
    .limit(1);
  if (!org) return;
  if (!(await consumeRateLimit(`tax-alert:${orgId}`, { limit: 1, windowMs: DAY_MS }, now)).allowed) return;

  const { reason, code } = old.at(-1)!;
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const to = org.billingEmail;
  if (to) {
    const mail = await send({
      to,
      ...taxNotRecorded({
        items: missing.map((m) => ({ kind: m.kind, orderNumber: m.orderNumber, url: `${base}/dashboard/orders/${m.orderId}` })),
        reason,
        yours: code === "configuration_required",
        integrationsUrl: `${base}/dashboard/integrations`,
      }),
    });
    if (!mail.sent) {
      result.problems.push(`Organization ${orgId} could not be told about missing tax records: ${mail.reason}`);
      return;
    }
    result.told++;
  }
  result.problems.push(
    `Organization ${orgId}: ${missing.length} ${missing.length === 1 ? "sale or refund is" : "sales or refunds are"} not on its Stripe Tax report after a day. Last reason: ${reason}`,
  );
  await db.insert(orderEvents).values(
    missing.map((m) =>
      note(
        m,
        `This ${m.kind} is not on your Stripe Tax report yet.${to ? ` We told you at ${to}, and` : " We"} keep trying for 90 days.`,
        { taxAlert: markerOf(m) },
      ),
    ),
  );
}
