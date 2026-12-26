import "server-only";

import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { languageInfo } from "@markii/renderer/languages";
import { siteHalted } from "../billing/standing-guard";
import { customerMemberships, customers, db, membershipTiers, organizations, sites } from "../db";
import { sendMerchantMail, sendPlatformMail } from "../email";
import {
  membershipEndedMail,
  renewalFailedMail,
  renewalProblemNotice,
} from "../email/templates/membership";
import { storefrontUrl } from "../queries";
import { accessEndsAt, membershipColumns } from "./memberships";
import { consumeRateLimit } from "../rate-limit-store";

/**
 * A membership renewal that could not be charged (§18.9, D73).
 *
 * **Nothing here takes access away or gives it back.** That is worked out from
 * the row on each request, with the days of grace the merchant chose
 * (`accessEndsAt`, D74). This records that the payment failed and tells the two people who
 * can do something about it: the member, who has the card, and the merchant.
 *
 * **One mail to each per invoice, not per attempt.** Stripe tries a card several
 * times over weeks. Whether it will try again is not something its event can be
 * trusted to say: the date is left out for accounts using Stripe's automations.
 * So a missing date never reads as "gave up"; the subscription ending does.
 */

/** Per store per day, to the merchant. The shared platform stream also carries everyone's sign-in codes. */
const MERCHANT_NOTICE_LIMIT = { limit: 50, windowMs: 24 * 60 * 60_000 };

export type FailedInvoice = {
  id: string;
  amountMinor: number;
  currency: string;
  /** Stripe's own page for paying this invoice, with any card. */
  payUrl: string | null;
  /** When Stripe says it will try again. Null means it did not say. */
  retryAt: Date | null;
};

type Outcome = { changed: boolean; detail: string; notify?: () => Promise<void> };

const ofAccount = (accountId: string) =>
  or(isNull(customerMemberships.stripeAccountId), eq(customerMemberships.stripeAccountId, accountId));

export async function recordRenewalFailure(
  accountId: string,
  subscriptionId: string,
  invoice: FailedInvoice,
  now = new Date(),
): Promise<Outcome> {
  const [row] = await db
    .update(customerMemberships)
    /** A first charge that was tried is no longer to come, so nobody is reminded of it (D116). */
    .set({ renewalFailedAt: now, renewalFailedInvoiceId: invoice.id, firstChargeAt: null, updatedAt: now })
    .where(
      and(
        eq(customerMemberships.stripeSubscriptionId, subscriptionId),
        ofAccount(accountId),
        isNull(customerMemberships.revokedAt),
        /** Already told about this one. */
        or(isNull(customerMemberships.renewalFailedInvoiceId), ne(customerMemberships.renewalFailedInvoiceId, invoice.id)),
        /** Stripe does not promise order: this one has been paid since. */
        or(isNull(customerMemberships.lastRenewalInvoiceId), ne(customerMemberships.lastRenewalInvoiceId, invoice.id)),
      ),
    )
    .returning({ id: customerMemberships.id });
  if (!row) {
    /** A first payment that fails has no membership yet, and the shopper is on the checkout page reading why. */
    return {
      changed: false,
      detail: `Invoice ${invoice.id} for ${subscriptionId}: no membership to mark, or already recorded or paid.`,
    };
  }
  return {
    changed: true,
    detail: `Renewal payment ${invoice.id} failed for membership ${row.id}; member and merchant to be told.`,
    notify: () => tellAboutFailure(row.id, invoice),
  };
}

/**
 * Stripe ended the subscription: it gave up on the card, or someone cancelled it
 * in Stripe. Until this, the membership went on saying it renews.
 */
export async function recordSubscriptionEnded(
  accountId: string,
  subscriptionId: string,
  reason: string | null,
  now = new Date(),
): Promise<Outcome> {
  const [row] = await db
    .update(customerMemberships)
    .set({ renewalCanceledAt: now, updatedAt: now })
    .where(
      and(
        eq(customerMemberships.stripeSubscriptionId, subscriptionId),
        ofAccount(accountId),
        /** Set when it was stopped from here, which needs no second notice. */
        isNull(customerMemberships.renewalCanceledAt),
      ),
    )
    .returning({
      id: customerMemberships.id,
      revokedAt: customerMemberships.revokedAt,
      failedAt: customerMemberships.renewalFailedAt,
    });
  if (!row) return { changed: false, detail: `Subscription ${subscriptionId} ended; nothing here was still renewing on it.` };

  const unpaid = !row.revokedAt && (reason === "payment_failed" || (row.failedAt !== null && reason !== "cancellation_requested"));
  return {
    changed: true,
    detail: `Subscription ${subscriptionId} ended (${reason ?? "no reason given"}); membership ${row.id} will not renew. What they paid for still runs.`,
    ...(unpaid ? { notify: () => tellAboutEnd(row.id) } : {}),
  };
}

export async function loadMembership(membershipId: number) {
  const [row] = await db
    .select({
      ...membershipColumns,
      id: customerMemberships.id,
      stripeAccountId: customerMemberships.stripeAccountId,
      firstChargeAt: customerMemberships.firstChargeAt,
      firstChargeRemindedAt: customerMemberships.firstChargeRemindedAt,
      joinMailDueAt: customerMemberships.joinMailDueAt,
      tier: membershipTiers.name,
      customerId: customers.id,
      email: customers.email,
      authUserId: customers.authUserId,
      site: sites,
      billingEmail: organizations.billingEmail,
    })
    .from(customerMemberships)
    .innerJoin(membershipTiers, eq(membershipTiers.id, customerMemberships.tierId))
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(and(eq(customerMemberships.id, membershipId), isNotNull(sites.orgId)))
    .limit(1);
  return row ?? null;
}
export type LoadedMembership = NonNullable<Awaited<ReturnType<typeof loadMembership>>>;

/** The language they signed up in, when the store still offers it (D55), else the store's. */
export async function memberLanguage(row: LoadedMembership): Promise<string> {
  if (!row.authUserId) return row.site.defaultLanguage;
  const [user] = await db.execute<{ lang: string | null }>(
    sql`select raw_user_meta_data->>'lang' as lang from auth.users where id::text = ${row.authUserId} limit 1`,
  );
  return user?.lang && (row.site.languages ?? []).includes(user.lang) ? user.lang : row.site.defaultLanguage;
}

/** What the member can still open, as a date in the mail's language, or null when access has already run out. */
function accessUntil(row: LoadedMembership, lang: string): string | null {
  const endsAt = accessEndsAt(row);
  if (!endsAt || endsAt <= new Date()) return null;
  return writtenDate(endsAt, lang);
}

export function writtenDate(date: Date, lang: string): string {
  return new Intl.DateTimeFormat(languageInfo(lang).locale, { dateStyle: "long", timeZone: "UTC" }).format(date);
}

export function storeAddress(row: LoadedMembership, lang: string): string {
  return `${storefrontUrl(row.site)}${lang === row.site.defaultLanguage ? "" : `/${lang}`}`;
}

async function tellAboutFailure(membershipId: number, invoice: FailedInvoice): Promise<void> {
  const row = await loadMembership(membershipId);
  if (!row) return;
  /** A store that is offline is not collecting, and must not ask a member to pay for it. */
  if ((await siteHalted(row.site.id)).halted) return;

  const lang = await memberLanguage(row);
  const mail = renewalFailedMail({
    storeName: row.site.name,
    tier: row.tier,
    amountMinor: invoice.amountMinor,
    currency: invoice.currency,
    accessUntil: accessUntil(row, lang),
    payUrl: invoice.payUrl ?? `${storeAddress(row, lang)}/account`,
    lang,
  });
  const told = await sendMerchantMail(row.site.orgId!, {
    to: row.email,
    ...mail,
    template: "membership_renewal_failed",
    siteId: row.site.id,
  });
  await tellMerchant(row, {
    kind: "failed",
    memberTold: told.sent,
    amountMinor: invoice.amountMinor,
    currency: invoice.currency,
    retryAt: invoice.retryAt,
  });
}

async function tellAboutEnd(membershipId: number): Promise<void> {
  const row = await loadMembership(membershipId);
  if (!row) return;
  if ((await siteHalted(row.site.id)).halted) return;

  const lang = await memberLanguage(row);
  const mail = membershipEndedMail({
    storeName: row.site.name,
    tier: row.tier,
    accessUntil: accessUntil(row, lang),
    storeUrl: storeAddress(row, lang),
    lang,
  });
  const told = await sendMerchantMail(row.site.orgId!, {
    to: row.email,
    ...mail,
    template: "membership_ended",
    siteId: row.site.id,
  });
  await tellMerchant(row, { kind: "ended", memberTold: told.sent });
}

/** Markii's own mail to the merchant, so to the billing email, as a new order is (D66). */
export async function tellMerchant(
  row: LoadedMembership,
  problem:
    | { kind: "not_reminded"; memberTold: false; free: boolean; amountMinor: number; currency: string; chargeAt: Date }
    | { kind: "not_confirmed"; memberTold: false }
    | { kind: "failed"; memberTold: boolean; amountMinor: number; currency: string; retryAt: Date | null }
    | { kind: "ended"; memberTold: boolean },
): Promise<void> {
  if (!row.billingEmail) return;
  const budget = await consumeRateLimit(`renewal-notice:site:${row.site.id}`, MERCHANT_NOTICE_LIMIT);
  if (!budget.allowed) return;
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const sent = await sendPlatformMail({
    to: row.billingEmail,
    replyTo: row.email,
    ...renewalProblemNotice({
      ...problem,
      storeName: row.site.name,
      tier: row.tier,
      memberEmail: row.email,
      accessUntil: accessUntil(row, "en"),
      url: `${base}/dashboard/customers/${row.customerId}`,
    }),
  });
  if (!sent.sent && sent.provider !== "none") console.error(`[memberships] renewal notice for site ${row.site.id} was not sent: ${sent.reason}`);
}
