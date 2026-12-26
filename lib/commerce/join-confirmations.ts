import "server-only";

import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import { siteHalted } from "../billing/standing-guard";
import { customerMemberships, customers, db, sites } from "../db";
import { sendMerchantMail } from "../email";
import { loadSendingCap } from "../email/sending-cap-guard";
import { isSesConfigured } from "../email/ses";
import { suppressionFor } from "../email/suppression";
import { membershipJoinedMail } from "../email/templates/membership";
import { consumeRateLimit } from "../rate-limit-store";
import { nextChargeOf } from "./membership-billing";
import { loadMembership, memberLanguage, storeAddress, tellMerchant, writtenDate } from "./membership-failures";

/**
 * Emails a new member of a renewing membership what they agreed to (§18.9, D117):
 * what they paid, what they will be charged and when, and how to cancel.
 *
 * Visa asks for it on joining, even when nothing was charged. A renewing membership
 * makes no order, so no receipt says any of this.
 *
 * Sent as soon as Stripe reports the first invoice paid. `join_mail_due_at` stays set
 * until it has gone, so the hourly job finds one that did not and tries for three days.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const GIVE_UP_AFTER_MS = 72 * HOUR_MS;
/** By now it is not a hiccup. */
const TELL_MERCHANT_AFTER_MS = 4 * HOUR_MS;
/** Longer than the webhook can still be sending its own. */
const LEAVE_ALONE_MS = 10 * MINUTE_MS;
const RUN_BUDGET_MS = 60_000;
/** One try per member in this window, whichever of the webhook and the job gets there first. */
const CLAIM = { limit: 1, windowMs: 45 * MINUTE_MS };
const TELL_ONCE = { limit: 1, windowMs: 7 * 24 * HOUR_MS };
/** This many in a row is the provider being down, not a bad address. */
const PROVIDER_DOWN_AFTER = 5;

type Options = { send?: typeof sendMerchantMail; tell?: typeof tellMerchant; read?: typeof nextChargeOf };
type Outcome = {
  /** `waiting` is tried again later; `dropped` never will be. */
  result: "sent" | "failed" | "waiting" | "dropped";
  problem?: string;
};

export async function confirmJoining(id: number, now: Date = new Date(), opts: Options = {}): Promise<Outcome> {
  const [send, tell, read] = [opts.send ?? sendMerchantMail, opts.tell ?? tellMerchant, opts.read ?? nextChargeOf];
  const row = await loadMembership(id);
  if (!row?.joinMailDueAt || !row.stripeSubscriptionId || !row.stripeAccountId) return { result: "dropped" };
  const { stripeSubscriptionId: subscription } = row;
  /** Only this joining: they may have left and joined again since. */
  const done = async (result: Outcome["result"]): Promise<Outcome> => {
    await db
      .update(customerMemberships)
      .set({ joinMailDueAt: null })
      .where(and(eq(customerMemberships.id, id), eq(customerMemberships.stripeSubscriptionId, subscription)));
    return { result };
  };

  const age = now.getTime() - row.joinMailDueAt.getTime();
  /** Its terms are no longer true for someone who has stopped it. */
  if (age > GIVE_UP_AFTER_MS || row.revokedAt || row.renewalCanceledAt) return done("dropped");
  /** An offline store charges nobody, so what comes next cannot be said. */
  if ((await siteHalted(row.site.id)).halted) return { result: "waiting" };
  if (!(await consumeRateLimit(`member-joined:${subscription}`, CLAIM, now)).allowed) return { result: "waiting" };

  const looked = await read(row.stripeAccountId, subscription, now);
  if (!looked.ok) return { result: "failed", problem: `Membership ${id}: Stripe could not say what it costs. ${looked.message}` };
  const { charge } = looked;
  if (charge.state === "none") return done("dropped");
  /** Stripe may not have caught up with its own event yet. */
  if (charge.state === "past" || !charge.joined) return { result: "waiting" };

  const orgId = row.site.orgId!;
  const warnMerchant = async () => {
    if (!(await consumeRateLimit(`member-joined-alert:${subscription}`, TELL_ONCE, now)).allowed) return;
    await tell(row, { kind: "not_confirmed", memberTold: false });
  };
  /** An address that bounced or called the store's mail spam is never written to again. */
  if (await suppressionFor(orgId, row.email)) {
    await warnMerchant();
    return done("dropped");
  }

  let outcome: Outcome = { result: "waiting" };
  /** Asked first: a send over the limit cannot go, and would only add a line to the log. */
  if ((await loadSendingCap(orgId, now))?.allowed !== false) {
    const lang = await memberLanguage(row);
    const mail = membershipJoinedMail({
      storeName: row.site.name,
      tier: row.tier,
      joinedOn: writtenDate(charge.joined.at, lang),
      paidMinor: charge.joined.paidMinor,
      amountMinor: charge.totalMinor,
      currency: charge.currency,
      date: writtenDate(charge.at, lang),
      interval: charge.interval,
      free: charge.free,
      accountUrl: `${storeAddress(row, lang)}/account`,
      lang,
    });
    const sent = await send(orgId, { to: row.email, ...mail, template: "membership_joined", siteId: row.site.id });
    if (sent.sent) return done("sent");
    outcome = { result: "failed", problem: `Membership ${id}: the joining email was not sent. ${sent.reason}` };
  }
  if (age >= TELL_MERCHANT_AFTER_MS) await warnMerchant();
  return outcome;
}

export type JoinConfirmations = { due: number; sent: number; failed: number; problems: string[] };

/** Tries again those the webhook could not send. */
export async function sweepJoinConfirmations(
  now: Date = new Date(),
  opts: Options & { onlyOrgId?: string; budgetMs?: number } = {},
): Promise<JoinConfirmations> {
  const result: JoinConfirmations = { due: 0, sent: 0, failed: 0, problems: [] };
  // No merchant mail on this deployment at all, so nothing here failed.
  if (!opts.send && !isSesConfigured()) return result;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);

  const rows = await db
    .select({ id: customerMemberships.id })
    .from(customerMemberships)
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(
      and(
        isNotNull(customerMemberships.joinMailDueAt),
        lte(customerMemberships.joinMailDueAt, new Date(now.getTime() - LEAVE_ALONE_MS)),
        opts.onlyOrgId ? eq(sites.orgId, opts.onlyOrgId) : sql`true`,
      ),
    )
    .orderBy(customerMemberships.joinMailDueAt);
  result.due = rows.length;

  let inARow = 0;
  for (const { id } of rows) {
    if (Date.now() >= stopAt) {
      result.problems.push("Ran out of time before looking at every new member.");
      break;
    }
    let outcome: Outcome;
    try {
      outcome = await confirmJoining(id, now, opts);
    } catch (e) {
      console.error(`[join-confirmations] ${id}`, e);
      outcome = { result: "failed", problem: `Membership ${id}: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (outcome.problem) result.problems.push(outcome.problem);
    if (outcome.result === "sent") {
      result.sent++;
      inARow = 0;
    } else if (outcome.result === "failed") {
      result.failed++;
      if (++inARow >= PROVIDER_DOWN_AFTER) {
        result.problems.push(`Stopped after ${PROVIDER_DOWN_AFTER} joining emails failed in a row.`);
        break;
      }
    }
  }
  return result;
}
