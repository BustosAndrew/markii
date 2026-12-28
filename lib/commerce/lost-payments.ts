import "server-only";

import { and, asc, eq, gt, isNotNull, isNull, lt, ne, not, or, sql } from "drizzle-orm";
import { checkoutSessions, db, organizations, sites } from "../db";
import { sendPlatformMail } from "../email";
import { unmatchedPaymentNotice } from "../email/templates";
import { paymentAccount } from "../payments/accounts";
import { retrievePaymentIntent, type IntentStatus } from "../payments/stripe-charges";
import { PAYMENT_RECOVERY_DAYS } from "../retention";
import { completeCheckout } from "./orders";
import { isPendingPayment, pendingPayments } from "./payable-checkouts";
import { endPendingPayment, keepForPendingPayment, pendingToAsk } from "./pending-payments";

/**
 * Card payments that went through and left no order (D75).
 *
 * An order is made when the shopper's browser confirms or when Stripe's
 * `payment_intent.succeeded` arrives. If neither does, the shopper has paid and
 * nobody here knows. This asks Stripe about every checkout that never completed,
 * and makes the order it should have had.
 */

/** Begins the note on a Stripe event for a Markii payment whose checkout is gone. The daily report looks for it. */
export const PAID_WITHOUT_CHECKOUT = "Paid, but its checkout is gone:";

const MINUTE_MS = 60_000;
/** Longer than a shopper normally takes, and than Stripe's first delivery. */
const LEAVE_ALONE_MS = 30 * MINUTE_MS;
const GIVE_UP_AFTER_MS = PAYMENT_RECOVERY_DAYS * 24 * 60 * MINUTE_MS;
const RUN_BUDGET_MS = 200_000;
const BATCH = 200;
/** This many in a row is Stripe being down, not one bad payment. */
const STRIPE_DOWN_AFTER = 5;

type Session = typeof checkoutSessions.$inferSelect;

/**
 * Records that a payment is not the amount its checkout was for, and tells the
 * merchant once. No order is made: paying less than the basket must not release
 * the goods, and only the merchant can say what a different amount was for.
 */
export async function flagUnmatchedPayment(session: Session, paidMinor: number): Promise<(() => Promise<void>) | null> {
  const [claimed] = await db
    .update(checkoutSessions)
    .set({ paymentProblemAt: new Date() })
    .where(and(eq(checkoutSessions.id, session.id), isNull(checkoutSessions.paymentProblemAt)))
    .returning({ id: checkoutSessions.id });
  if (!claimed) return null;

  return async () => {
    const [store] = await db
      .select({ name: sites.name, billingEmail: organizations.billingEmail })
      .from(sites)
      .innerJoin(organizations, eq(organizations.id, sites.orgId))
      .where(eq(sites.id, session.siteId))
      .limit(1);
    if (!store?.billingEmail) return;
    const sent = await sendPlatformMail({
      to: store.billingEmail,
      ...(session.email ? { replyTo: session.email } : {}),
      ...unmatchedPaymentNotice({
        storeName: store.name,
        paidMinor,
        expectedMinor: session.totalMinor,
        currency: session.currency,
        customerEmail: session.email,
        paymentReference: session.paymentReference ?? "",
      }),
    });
    if (!sent.sent) console.error(`[payments] the notice about checkout ${session.id} was not sent: ${sent.reason}`);
  };
}

export type LostPaymentSweep = {
  checked: number;
  /** Orders made for payments that had none. */
  recovered: number[];
  unmatched: number;
  /** Bank payments that turned out not to be paid. */
  failed: number;
  problems: string[];
};

/**
 * Asks Stripe about checkouts that were opened for a card and never completed.
 *
 * Each is asked about at about 1, 4, 16 and 64 hours, not every hour: most are
 * simply abandoned, and a few (a tab left open) are paid much later.
 *
 * **One whose payment is on its way is asked about every hour until it ends** (D169),
 * however long that takes. This, not an event, is what finds out: it works whether or
 * not Stripe is set up to send one.
 *
 * Safe beside the webhook and the browser: `completeCheckout` takes a lock and
 * hands back the order that already exists.
 */
export async function sweepLostPayments(
  now: Date = new Date(),
  opts: {
    clock?: () => number;
    onlyOrgId?: string;
    read?: (accountId: string, paymentIntentId: string) => Promise<IntentStatus>;
  } = {},
): Promise<LostPaymentSweep> {
  const clock = opts.clock ?? Date.now;
  const read = opts.read ?? retrievePaymentIntent;
  const start = clock();
  const { createdAt, paymentCheckedAt } = checkoutSessions;

  /** Apart from the rest, so a day of abandoned checkouts cannot keep these waiting. */
  const onTheirWay = await db
    .select({ session: checkoutSessions, orgId: sites.orgId })
    .from(checkoutSessions)
    .innerJoin(sites, eq(sites.id, checkoutSessions.siteId))
    .where(and(pendingToAsk(now), isNull(checkoutSessions.paymentProblemAt), opts.onlyOrgId ? eq(sites.orgId, opts.onlyOrgId) : undefined))
    .orderBy(sql`${paymentCheckedAt} asc nulls first`, asc(createdAt))
    .limit(BATCH);

  const unfinished = await db
    .select({ session: checkoutSessions, orgId: sites.orgId })
    .from(checkoutSessions)
    .innerJoin(sites, eq(sites.id, checkoutSessions.siteId))
    .where(
      and(
        eq(checkoutSessions.provider, "stripe"),
        ne(checkoutSessions.status, "completed"),
        not(pendingPayments()),
        isNotNull(checkoutSessions.paymentReference),
        isNull(checkoutSessions.paymentProblemAt),
        lt(createdAt, new Date(now.getTime() - LEAVE_ALONE_MS)),
        gt(createdAt, new Date(now.getTime() - GIVE_UP_AFTER_MS)),
        or(
          isNull(paymentCheckedAt),
          sql`${now.toISOString()}::timestamptz - ${createdAt} >= 4 * (${paymentCheckedAt} - ${createdAt})`,
        ),
        opts.onlyOrgId ? eq(sites.orgId, opts.onlyOrgId) : undefined,
      ),
    )
    .orderBy(sql`${paymentCheckedAt} asc nulls first`, asc(createdAt))
    .limit(BATCH);

  const result: LostPaymentSweep = { checked: 0, recovered: [], unmatched: 0, failed: 0, problems: [] };
  let silent = 0;
  for (const { session, orgId } of [...onTheirWay, ...unfinished]) {
    if (clock() - start > RUN_BUDGET_MS) break;
    try {
      const accountId = orgId ? await paymentAccount(orgId, session.stripeAccountId) : null;
      // Without an account the merchant has disconnected Stripe, so nobody here can ask.
      if (accountId) {
        const intent = await read(accountId, session.paymentReference!);
        if (!intent.ok && !intent.gone) {
          result.problems.push(`Stripe could not be asked about a payment: ${intent.reason}`);
          if (++silent >= STRIPE_DOWN_AFTER) break;
          continue;
        }
        silent = 0;
        result.checked++;
        if (intent.ok && intent.paid) {
          if (intent.amountMinor !== session.totalMinor) {
            const tell = await flagUnmatchedPayment(session, intent.amountMinor);
            result.unmatched++;
            await tell?.();
          } else {
            const done = await completeCheckout({
              session,
              paymentReference: session.paymentReference!,
              payerReference: null,
            });
            if (!done.alreadyCompleted) {
              result.recovered.push(done.orderId);
              result.problems.push(
                `Order ${done.orderId} was paid for and missing, and has now been made. Stripe's event for ${session.paymentReference} did not make it.`,
              );
            }
          }
        } else if (intent.ok && intent.status === "processing") {
          await keepForPendingPayment(session.id, now);
        } else if (intent.ok && isPendingPayment(session)) {
          const tell = await endPendingPayment(session.id, now);
          if (tell) {
            result.failed++;
            result.problems.push(...(await tell()));
          }
        }
      }
      // Last, so anything that failed above is tried again next hour.
      await db.update(checkoutSessions).set({ paymentCheckedAt: now }).where(eq(checkoutSessions.id, session.id));
    } catch (e) {
      console.error(`[payments] checkout ${session.id}`, e);
      result.problems.push(
        `Checkout ${session.id} (payment ${session.paymentReference}) could not be settled: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return result;
}
