import "server-only";

import { and, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { siteHalted } from "../billing/standing-guard";
import { customerMemberships, customers, db, sites } from "../db";
import { sendMerchantMail } from "../email";
import { loadSendingCap } from "../email/sending-cap-guard";
import { isSesConfigured } from "../email/ses";
import { suppressionFor } from "../email/suppression";
import { firstChargeMail } from "../email/templates/membership";
import { consumeRateLimit } from "../rate-limit-store";
import { nextChargeOf } from "./membership-billing";
import { loadMembership, memberLanguage, storeAddress, tellMerchant, writtenDate } from "./membership-failures";

/**
 * Tells a member who started free, or at a lower first price, that their first full
 * payment is coming (§18.9, D116, D117).
 *
 * **Seven days before, which is the one moment both card networks accept.** Visa
 * asks for at least seven, Mastercard for three to seven. One that could not be sent
 * is tried again until the charge, because late is better than never.
 *
 * What it says comes from Stripe at the time of sending (`nextChargeOf`), and so
 * does the date: `first_charge_at` only says when to look. A store that is offline
 * as the date comes round has that charge voided, so the date moves on a period and
 * the member is told again.
 */

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** The job is hourly, and the hour it runs late must not eat into the seven days. */
const REMIND_AHEAD_MS = 7 * DAY_MS + 2 * HOUR_MS;
/** By now it is not a hiccup, and the merchant still has time to write themselves. */
const TELL_MERCHANT_MS = 3 * DAY_MS;
/** Long enough for Stripe to have charged and said so. Past it, the charge did not happen. */
const MOVED_AFTER_MS = 2 * DAY_MS;
const RUN_BUDGET_MS = 200_000;
/** One try per member in this window, whichever run gets there first. */
const CLAIM = { limit: 1, windowMs: 6 * HOUR_MS };
const TELL_ONCE = { limit: 1, windowMs: 30 * DAY_MS };
/** This many in a row is the provider being down, not a bad address. */
const PROVIDER_DOWN_AFTER = 5;

export type FirstChargeReminders = { due: number; sent: number; failed: number; problems: string[] };

export async function sweepFirstChargeReminders(
  now: Date = new Date(),
  opts: {
    onlyOrgId?: string;
    send?: typeof sendMerchantMail;
    tell?: typeof tellMerchant;
    read?: typeof nextChargeOf;
    budgetMs?: number;
  } = {},
): Promise<FirstChargeReminders> {
  const result: FirstChargeReminders = { due: 0, sent: 0, failed: 0, problems: [] };
  // No merchant mail on this deployment at all, so nothing here failed.
  if (!opts.send && !isSesConfigured()) return result;
  const [send, tell, read] = [opts.send ?? sendMerchantMail, opts.tell ?? tellMerchant, opts.read ?? nextChargeOf];
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);

  /** Every one of them, soonest first: a limit here would let one offline store hold back the rest (D102). */
  const rows = await db
    .select({ id: customerMemberships.id, siteId: sites.id, orgId: sites.orgId })
    .from(customerMemberships)
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(
      and(
        isNotNull(customerMemberships.firstChargeAt),
        isNotNull(customerMemberships.stripeSubscriptionId),
        isNotNull(customerMemberships.stripeAccountId),
        isNull(customerMemberships.revokedAt),
        isNull(customerMemberships.renewalCanceledAt),
        or(
          and(
            isNull(customerMemberships.firstChargeRemindedAt),
            lte(customerMemberships.firstChargeAt, new Date(now.getTime() + REMIND_AHEAD_MS)),
          ),
          lte(customerMemberships.firstChargeAt, new Date(now.getTime() - MOVED_AFTER_MS)),
        ),
        opts.onlyOrgId ? eq(sites.orgId, opts.onlyOrgId) : sql`true`,
      ),
    )
    .orderBy(customerMemberships.firstChargeAt);
  result.due = rows.length;

  const offline = new Map<number, boolean>();
  const overCap = new Map<string, boolean>();
  let inARow = 0;
  for (const { id, siteId, orgId } of rows) {
    if (Date.now() >= stopAt) {
      result.problems.push("Ran out of time before looking at every member due a reminder.");
      break;
    }
    try {
      /** An offline store is not charging anybody. */
      if (!offline.has(siteId)) offline.set(siteId, (await siteHalted(siteId)).halted);
      if (offline.get(siteId)) continue;
      if (!(await consumeRateLimit(`first-charge:${id}`, CLAIM, now)).allowed) continue;

      const row = await loadMembership(id);
      if (!row?.firstChargeAt || !row.stripeSubscriptionId || !row.stripeAccountId) continue;
      const looked = await read(row.stripeAccountId, row.stripeSubscriptionId, now);
      if (!looked.ok) {
        result.failed++;
        result.problems.push(`Membership ${id}: Stripe could not say when it is first charged. ${looked.message}`);
        continue;
      }
      const { charge } = looked;
      const seen = and(eq(customerMemberships.id, id), eq(customerMemberships.stripeSubscriptionId, row.stripeSubscriptionId));
      if (charge.state === "past") {
        await db.update(customerMemberships).set({ firstChargeAt: null }).where(seen);
        continue;
      }
      if (charge.state === "none") continue;

      const moved = Math.abs(charge.at.getTime() - row.firstChargeAt.getTime()) > DAY_MS;
      if (moved) {
        await db.update(customerMemberships).set({ firstChargeAt: charge.at, firstChargeRemindedAt: null }).where(seen);
      }
      const left = charge.at.getTime() - now.getTime();
      if (left > REMIND_AHEAD_MS || (row.firstChargeRemindedAt && !moved)) continue;

      const { dueMinor: amountMinor, currency, free } = charge;
      /** Covered by credit they have with the store, so nothing is about to be charged. */
      if (amountMinor === 0) continue;
      const warnMerchant = async () => {
        if (!(await consumeRateLimit(`first-charge-alert:${id}`, TELL_ONCE, now)).allowed) return;
        await tell(row, { kind: "not_reminded", memberTold: false, free, amountMinor, currency, chargeAt: charge.at });
      };
      /** An address that bounced or called the store's mail spam is never written to again. */
      if (await suppressionFor(orgId, row.email)) {
        await warnMerchant();
        continue;
      }
      /** Asked first: a send over the limit cannot go, and would only add a line to the log. */
      if (!overCap.has(orgId)) overCap.set(orgId, (await loadSendingCap(orgId, now))?.allowed === false);
      if (!overCap.get(orgId)) {
        const lang = await memberLanguage(row);
        const mail = firstChargeMail({
          storeName: row.site.name,
          tier: row.tier,
          amountMinor,
          currency,
          date: writtenDate(charge.at, lang),
          interval: charge.interval,
          free,
          accountUrl: `${storeAddress(row, lang)}/account`,
          lang,
        });
        const sent = await send(orgId, { to: row.email, ...mail, template: "membership_first_charge", siteId });
        if (sent.sent) {
          /** After the send: a crash in between repeats a reminder, where the other order would lose one. */
          await db.update(customerMemberships).set({ firstChargeRemindedAt: now }).where(seen);
          result.sent++;
          inARow = 0;
          continue;
        }
        result.failed++;
        result.problems.push(`Membership ${id}: the reminder was not sent. ${sent.reason}`);
        inARow++;
      }
      if (left <= TELL_MERCHANT_MS) await warnMerchant();
      if (inARow >= PROVIDER_DOWN_AFTER) {
        result.problems.push(`Stopped after ${PROVIDER_DOWN_AFTER} reminders failed in a row.`);
        break;
      }
    } catch (e) {
      console.error(`[membership-reminders] ${id}`, e);
      result.failed++;
      result.problems.push(`Membership ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}
