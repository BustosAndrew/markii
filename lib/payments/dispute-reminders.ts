import "server-only";

import { and, asc, eq, gt, isNull, like, lte, notLike } from "drizzle-orm";
import { db, disputes, orderEvents, orders, organizations, sites } from "../db";
import { sendPlatformMail } from "../email";
import { disputeReminder } from "../email/templates";
import { getIntegration } from "../integrations";
import { entitlementsFor } from "../plans";
import { accountForPayment } from "./accounts";
import { REMINDER_DAYS, reminderDue } from "./dispute-reminder-times";
import { disputeState } from "./dispute-state";
import { readLiveDispute } from "./stripe-disputes";

/**
 * Emails merchants with Chargeback Assist before a dispute's deadline (§20, D166).
 *
 * One email an account a run, however many are due. **Stripe is asked first**, so a
 * merchant who replied there a minute ago is not chased, and the email can say
 * whether a draft is waiting. When it does not answer the reminder still goes: one
 * too many costs a glance, one too few costs the sale.
 *
 * Marked before the send, so two runs cannot both tell, and unmarked if it fails, so
 * the next run tries again. Appeals are left out: whether one is worth its fee is not
 * something to nag about.
 */

const RUN_BUDGET_MS = 200_000;

export type ReminderSweep = { accounts: number; disputes: number; sent: number; failed: number; problems: string[] };

export async function sweepDisputeReminders(
  opts: { now?: Date; budgetMs?: number; send?: typeof sendPlatformMail } = {},
): Promise<ReminderSweep> {
  const now = opts.now ?? new Date();
  const send = opts.send ?? sendPlatformMail;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const result: ReminderSweep = { accounts: 0, disputes: 0, sent: 0, failed: 0, problems: [] };

  const rows = await db
    .select({ d: disputes, org: organizations, storeName: sites.name, orderNumber: orders.number })
    .from(disputes)
    .innerJoin(organizations, eq(organizations.id, disputes.orgId))
    .leftJoin(sites, eq(sites.id, disputes.siteId))
    .leftJoin(orders, eq(orders.id, disputes.orderId))
    .where(
      and(
        like(disputes.status, "%needs_response"),
        notLike(disputes.status, "appeal%"),
        gt(disputes.evidenceDueAt, now),
        lte(disputes.evidenceDueAt, new Date(now.getTime() + Math.max(...REMINDER_DAYS) * 86_400_000)),
        isNull(organizations.closedAt),
        isNull(organizations.suspendedAt),
      ),
    )
    .orderBy(asc(disputes.evidenceDueAt));

  const byOrg = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.org.billingEmail || !entitlementsFor(r.org).addOns.chargebackAssist || reminderDue(r.d, now) === null) continue;
    byOrg.set(r.org.id, [...(byOrg.get(r.org.id) ?? []), r]);
  }

  for (const [orgId, found] of byOrg) {
    if (Date.now() >= stopAt) {
      result.problems.push(`Ran out of time after ${result.accounts} of ${byOrg.size} accounts.`);
      break;
    }
    try {
      result.accounts++;
      await remind(orgId, found, now, send, result);
    } catch (e) {
      result.failed++;
      result.problems.push(`Account ${orgId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}

type Row = { d: typeof disputes.$inferSelect; org: typeof organizations.$inferSelect; storeName: string | null; orderNumber: number | null };

async function remind(orgId: string, found: Row[], now: Date, send: typeof sendPlatformMail, result: ReminderSweep) {
  const connection = await getIntegration(orgId, "stripe");
  const checked = await Promise.all(
    found.map(async (r) => {
      const account = accountForPayment(connection, r.d.stripeAccountId);
      const live = account ? await readLiveDispute(account, r.d.id) : null;
      return { ...r, live: live?.ok ? live.dispute : null };
    }),
  );
  const open = checked.filter((r) => !r.live || (!r.live.replied && disputeState(r.live.status) === "needs_reply"));
  if (open.length === 0) return;

  /** Only while it is as it was read: another run that got there first has changed it. */
  const told: typeof open = [];
  for (const r of open) {
    const [mine] = await db
      .update(disputes)
      .set({ remindedAt: now })
      .where(and(eq(disputes.id, r.d.id), r.d.remindedAt ? eq(disputes.remindedAt, r.d.remindedAt) : isNull(disputes.remindedAt)))
      .returning({ id: disputes.id });
    if (mine) told.push(r);
  }
  if (told.length === 0) return;

  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const to = told[0].org.billingEmail;
  const mail = await send({
    to,
    ...disputeReminder({
      disputes: told.map((r) => ({
        amountMinor: r.d.amountMinor,
        currency: r.d.currency,
        orderNumber: r.orderNumber,
        storeName: r.storeName,
        replyBy: r.d.evidenceDueAt!,
        draftSaved: r.live ? r.live.drafted : null,
        livemode: r.d.livemode,
        url: `${base}/dashboard/orders/disputes/${r.d.id}`,
      })),
      listUrl: `${base}/dashboard/orders/disputes?group=needs_reply`,
    }),
  });
  if (mail.sent) {
    result.sent++;
    result.disputes += told.length;
    const noted = told.filter((r) => r.d.orderId);
    if (noted.length > 0) {
      await db.insert(orderEvents).values(
        noted.map((r) => ({
          orderId: r.d.orderId!,
          type: "email_sent" as const,
          message: `Reminded you at ${to} to reply to this dispute.`,
          data: { to, template: "dispute_reminder", dispute: r.d.id },
          visibility: "internal" as const,
          actorType: "system" as const,
          actorLabel: "Markii",
        })),
      );
    }
    return;
  }
  /** A deployment with no platform mail at all (self-hosted, local): trying again cannot help. */
  if (mail.provider === "none") return;
  for (const r of told) await db.update(disputes).set({ remindedAt: r.d.remindedAt }).where(eq(disputes.id, r.d.id));
  result.failed++;
  result.problems.push(`Account ${orgId}: ${mail.reason}`);
}
