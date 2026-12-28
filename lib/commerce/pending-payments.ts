import "server-only";

import { and, eq, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { carts, checkoutSessions, db, inventoryLedger, inventoryReservations, sites, type Site } from "../db";
import { sendMerchantMail, sendPlatformMail } from "../email";
import { storeRecipients } from "../email/store-recipients";
import { bankPaymentNotice, paymentOnItsWay, paymentNotCompleted } from "../email/templates";
import { translateCartLines } from "../i18n/cart";
import { storefrontUrl } from "../queries";
import { consumeRateLimit } from "../rate-limit-store";
import { isPendingPayment, pendingPayments } from "./payable-checkouts";
import { releaseForSession } from "./reservations";

/**
 * Bank payments that take days to arrive (D169).
 *
 * A bank debit is accepted at checkout and confirmed by the bank up to two weeks
 * later. The checkout held its stock for fifteen minutes and then let it go, so the
 * item could be sold again before the money came. Nobody was told a payment was on
 * its way, and nobody was told when one failed.
 *
 * Now the checkout is marked, and **keeps its stock until Stripe says how it ended**:
 * - paid: `completeCheckout` makes the order, as for any other payment;
 * - not paid: `endPendingPayment` gives the stock back and tells them both.
 *
 * There is no order meanwhile. One would let the goods be sent, a download be opened
 * and the sale be counted before anybody was paid.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * How long the stock is kept each time Stripe says the payment is still on its way.
 * It is asked every hour, so this only runs out when Stripe can no longer be asked,
 * for example because the merchant disconnected it.
 */
const HOLD_MS = 7 * DAY_MS;

/**
 * Some payments are "processing" for a few seconds. They are told about only once it
 * is clear that this is not one of those, or the shopper gets two emails at once.
 */
const TELL_AFTER_MS = 10 * MINUTE_MS;

/** A shopper whose payment failed days later can still open the cart they filled. */
const CART_AFTER_MS = 7 * DAY_MS;

const MERCHANT_MAIL_LIMIT = { limit: 100, windowMs: DAY_MS };

type Session = typeof checkoutSessions.$inferSelect;

/**
 * Stripe says this checkout's payment is on its way: keep its stock for it.
 *
 * Safe to call as often as Stripe is asked. A hold that had already been given back is
 * taken again, even when somebody else has bought the unit since: this shopper has
 * paid as far as they can, so showing it as sold out is the lesser mistake.
 */
export async function keepForPendingPayment(sessionId: string, now: Date = new Date()): Promise<boolean> {
  const until = new Date(now.getTime() + HOLD_MS);
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(checkoutSessions).where(eq(checkoutSessions.id, sessionId)).limit(1).for("update");
    if (!session || session.provider !== "stripe" || session.status === "completed" || session.paymentProblemAt) return false;

    await tx
      .update(checkoutSessions)
      .set({ status: "processing", failureReason: null, paymentPendingAt: session.paymentPendingAt ?? now, expiresAt: until })
      .where(eq(checkoutSessions.id, sessionId));

    const r = inventoryReservations;
    const givenBack = await tx
      .update(r)
      .set({ status: "held", resolvedAt: null })
      .where(and(eq(r.checkoutSessionId, sessionId), eq(r.status, "released")))
      .returning();
    if (givenBack.length > 0) {
      await tx.insert(inventoryLedger).values(
        givenBack.map((h) => ({
          variantId: h.variantId,
          locationId: h.locationId,
          committedDelta: h.quantity,
          reason: `kept for a payment on its way, checkout ${sessionId}`,
          actorType: "system" as const,
        })),
      );
    }
    await tx.update(r).set({ expiresAt: until }).where(and(eq(r.checkoutSessionId, sessionId), eq(r.status, "held")));
    return true;
  });
}

/**
 * The bank did not pay: the stock goes back, and the shopper and the merchant are
 * told, once. Null when this was not a payment on its way, or somebody got here first.
 *
 * Only call it with Stripe's own answer. An event about an earlier attempt can arrive
 * after a later one was accepted.
 */
export async function endPendingPayment(sessionId: string, now: Date = new Date()): Promise<(() => Promise<string[]>) | null> {
  const ended = await db.transaction(async (tx) => {
    const [session] = await tx.select().from(checkoutSessions).where(eq(checkoutSessions.id, sessionId)).limit(1).for("update");
    if (!session || !isPendingPayment(session)) return null;
    await releaseForSession(tx, sessionId, "the bank payment was not completed");
    // Unmarked, so paying it again by another bank starts afresh, emails included.
    await tx
      .update(checkoutSessions)
      .set({ status: "failed", failureReason: "the bank payment was not completed", paymentPendingAt: null, paymentPendingToldAt: null })
      .where(eq(checkoutSessions.id, sessionId));
    const lasts = new Date(now.getTime() + CART_AFTER_MS);
    await tx
      .update(carts)
      .set({ expiresAt: sql`greatest(${carts.expiresAt}, ${lasts.toISOString()}::timestamptz)` })
      .where(and(eq(carts.id, session.cartId), sql`${carts.status} <> 'converted'`));
    return session;
  });
  return ended ? () => tell(ended, "failed") : null;
}

/** Emails about payments that are on their way, and have been for a while. Run hourly. */
export async function tellAboutPendingPayments(
  now: Date = new Date(),
  opts: { onlyOrgId?: string } & Senders = {},
): Promise<{ told: number; problems: string[] }> {
  const s = checkoutSessions;
  const due = await db
    .select({ id: s.id })
    .from(s)
    .innerJoin(sites, eq(sites.id, s.siteId))
    .where(
      and(
        pendingPayments(),
        isNull(s.paymentPendingToldAt),
        lt(s.paymentPendingAt, new Date(now.getTime() - TELL_AFTER_MS)),
        opts.onlyOrgId ? eq(sites.orgId, opts.onlyOrgId) : undefined,
      ),
    )
    .orderBy(s.paymentPendingAt)
    .limit(200);

  const result = { told: 0, problems: [] as string[] };
  for (const { id } of due) {
    /** Claimed first: a crash costs one email rather than repeating it every hour. */
    const [claimed] = await db
      .update(s)
      .set({ paymentPendingToldAt: now })
      .where(and(eq(s.id, id), pendingPayments(), isNull(s.paymentPendingToldAt)))
      .returning();
    if (!claimed) continue;
    result.problems.push(...(await tell(claimed, "waiting", opts)));
    result.told++;
  }
  return result;
}

type Senders = { sendShopper?: typeof sendMerchantMail; sendMerchant?: typeof sendPlatformMail };

/** Never throws: what was decided about the payment stands whether or not the emails go. */
async function tell(session: Session, what: "waiting" | "failed", senders: Senders = {}): Promise<string[]> {
  const problems: string[] = [];
  try {
    const [site] = await db.select().from(sites).where(eq(sites.id, session.siteId)).limit(1);
    if (!site) return problems;
    for (const send of [tellShopper, tellMerchant]) {
      try {
        const problem = await send(session, site, what, senders);
        if (problem) problems.push(problem);
      } catch (e) {
        problems.push(e instanceof Error ? e.message : String(e));
      }
    }
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }
  for (const p of problems) console.error(`[payments] checkout ${session.id}: ${p}`);
  return problems.map((p) => `An email about a bank payment on store ${session.siteId} was not sent: ${p}`);
}

async function tellShopper(session: Session, site: Site, what: "waiting" | "failed", senders: Senders): Promise<string | null> {
  if (!session.email || !site.orgId) return null;
  const [cart] = await db.select({ token: carts.token, language: carts.language }).from(carts).where(eq(carts.id, session.cartId)).limit(1);
  const language =
    cart?.language && cart.language !== site.defaultLanguage && (site.languages ?? []).includes(cart.language) ? cart.language : null;
  const lines = await translateCartLines(
    site.id,
    language,
    session.lineSnapshot.map((l) => ({ productId: l.productId, variantId: l.variantId, title: l.title, variantTitle: l.variantTitle, quantity: l.quantity, subtotalMinor: l.subtotalMinor })),
  );
  const ctx = {
    storeName: site.name,
    items: lines.map((l) => ({ title: l.title, note: l.variantTitle, quantity: l.quantity, amountMinor: l.subtotalMinor })),
    totalMinor: session.totalMinor,
    currency: session.currency,
    supportEmail: site.contactEmail,
    lang: language ?? site.defaultLanguage,
  };
  const pages = `${storefrontUrl(site)}${language ? `/${language}` : ""}`;
  const mail =
    what === "waiting"
      ? paymentOnItsWay(ctx)
      : paymentNotCompleted({ ...ctx, cartUrl: cart ? `${pages}/cart?recover=${encodeURIComponent(cart.token)}` : pages });
  const sent = await (senders.sendShopper ?? sendMerchantMail)(site.orgId, {
    to: session.email,
    ...mail,
    template: what === "waiting" ? "payment_on_its_way" : "payment_not_completed",
    siteId: site.id,
  });
  // A deployment that sends no mail at all (local, self-hosted) has nothing to report.
  return sent.sent || sent.provider === "none" ? null : sent.reason;
}

async function tellMerchant(session: Session, site: Site, what: "waiting" | "failed", senders: Senders): Promise<string | null> {
  if (!site.newOrderEmails) return null;
  const to = await storeRecipients(site.id);
  if (to.length === 0) return null;
  if (!(await consumeRateLimit(`bank-payment-mail:site:${site.id}`, MERCHANT_MAIL_LIMIT)).allowed) return null;
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const sent = await (senders.sendMerchant ?? sendPlatformMail)({
    to,
    ...(session.email ? { replyTo: session.email } : {}),
    ...bankPaymentNotice({
      what,
      storeName: site.name,
      totalMinor: session.totalMinor,
      currency: session.currency,
      customerEmail: session.email,
      items: session.lineSnapshot.map((l) => `${l.quantity} × ${l.title}${l.variantTitle ? ` (${l.variantTitle})` : ""}`),
      url: `${base}/dashboard/orders?siteId=${site.id}`,
    }),
  });
  return sent.sent || sent.provider === "none" ? null : sent.reason;
}

/** Pending checkouts to ask Stripe about again: every one, however old, but not more than once an hour. */
export const pendingToAsk = (now: Date): SQL =>
  and(
    pendingPayments(),
    or(isNull(checkoutSessions.paymentCheckedAt), lt(checkoutSessions.paymentCheckedAt, new Date(now.getTime() - 50 * MINUTE_MS))),
  )!;
