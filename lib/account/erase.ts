import "server-only";

import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { deleteSignIns } from "../auth/sessions";
import { signupReviewRecipient } from "../auth/signup-review-sweep";
import { CLOSED_FOR_DAYS } from "../billing/standing";
import { cancelSubscriptionNow } from "../billing/stripe-billing";
import { endRenewals } from "../commerce/membership-renewals";
import {
  actionInvocations,
  agentProposals,
  agentSessions,
  agentUsage,
  apiTokens,
  blogPosts,
  customers,
  db,
  digitalAssets,
  disputes,
  downloadEvents,
  downloadGrants,
  dunningNotices,
  emailDeliveries,
  emailIdentities,
  emailSuppressions,
  fileUploads,
  integrations,
  licenceKeys,
  mfaRecoveryCodes,
  orders,
  organizations,
  readinessIssueStates,
  readinessSnapshots,
  siteDocuments,
  sites,
  staff,
  stripeWebhookEvents,
  t12NetSales,
  themeListings,
  usageRecords,
  type DbHandle,
  type Organization,
} from "../db";
import { detachTenantHost, isPlatformConfigured, unregisterDomain } from "../domains/platform";
import { sendPlatformMail } from "../email";
import { releaseDomain } from "../email/identity";
import { accountErased } from "../email/templates/account-closure";
import { invalidateCustomDomain } from "../domains";
import { deleteFolder, PRIVATE_BUCKET, PUBLIC_BUCKET } from "../storage";
import { SUPPORT_ADDRESS } from "./closure";

/**
 * Deleting a closed account's data (D70), {@link CLOSED_FOR_DAYS} days after its
 * owner closed it.
 *
 * **Outside services first, the database last.** The rows are the only record
 * of what has to be undone elsewhere — a subscription id, a domain, a file — so
 * a step that fails leaves them in place and the next night tries again. Every
 * step is safe to repeat.
 *
 * Which table goes and which stays is decided once, in `./erasure`, and a unit
 * test fails for a new table nobody has decided about.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a failing step can hold everything up. After this the data goes
 * anyway and a person is told what was left: a merchant who has disconnected
 * their Stripe account would otherwise keep their customers' data here for good.
 */
const GIVE_UP_AFTER_DAYS = 60;

/** Undoes what exists outside the database. Returns what it could not, in words for a person. */
async function releaseOutside(org: Organization, giveUp: boolean): Promise<string[]> {
  const problems: string[] = [];
  const attempt = async (what: string, fn: () => Promise<string | null>) => {
    try {
      const failed = await fn();
      if (failed) problems.push(`${what}: ${failed}`);
    } catch (e) {
      problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const stores = await db.select().from(sites).where(eq(sites.orgId, org.id));
  for (const site of stores) {
    await attempt(`memberships of ${site.slug}`, async () => {
      await endRenewals(org.id, { siteId: site.id });
      return null;
    });
  }
  // Nothing else is touched while a shopper could still be charged.
  if (problems.length > 0 && !giveUp) return problems;

  if (org.stripeSubscriptionId) {
    await attempt("Markii plan", async () => {
      const ended = await cancelSubscriptionNow(org.stripeSubscriptionId!);
      return ended.ok || ended.status === 404 ? null : ended.message;
    });
  }
  for (const site of isPlatformConfigured() ? stores : []) {
    await attempt(`addresses of ${site.slug}`, async () => {
      if (site.customDomain && site.domainStatus === "verified") {
        invalidateCustomDomain(site.customDomain);
        const own = await unregisterDomain(site.customDomain);
        if (!own.ok) return own.message;
      }
      const tenant = await detachTenantHost(site.slug);
      return tenant.ok ? null : tenant.message;
    });
  }
  for (const identity of await db.select().from(emailIdentities).where(eq(emailIdentities.orgId, org.id))) {
    await attempt(`email domain ${identity.domain}`, async () => {
      await releaseDomain(identity);
      return null;
    });
  }
  for (const bucket of [PUBLIC_BUCKET, PRIVATE_BUCKET] as const) {
    await attempt(`${bucket} files`, async () => {
      // A theme other merchants bought a licence for is theirs to go on installing (D54).
      const gone = await deleteFolder(bucket, `${org.id}/`, `${org.id}/marketplace/`);
      return gone.ok ? null : gone.message;
    });
  }
  return problems;
}

/** Everyone who signs in only because of this organization: its team, and its stores' shoppers. */
async function signInsToDelete(tx: DbHandle, orgId: string, siteIds: number[]): Promise<string[]> {
  const members = await tx.select({ id: staff.userId }).from(staff).where(eq(staff.orgId, orgId));
  const shoppers = siteIds.length
    ? await tx.select({ id: customers.authUserId }).from(customers).where(and(inArray(customers.siteId, siteIds), isNotNull(customers.authUserId)))
    : [];
  const ids = [...new Set([...members, ...shoppers].map((r) => r.id).filter((id): id is string => !!id))];
  if (ids.length === 0) return [];
  const elsewhere = [
    ...(await tx.select({ id: staff.userId }).from(staff).where(and(inArray(staff.userId, ids), ne(staff.orgId, orgId)))),
    ...(await tx
      .select({ id: customers.authUserId })
      .from(customers)
      .where(and(inArray(customers.authUserId, ids), siteIds.length ? notInArray(customers.siteId, siteIds) : undefined))),
    ...(await tx.select({ id: organizations.ownerId }).from(organizations).where(and(inArray(organizations.ownerId, ids), ne(organizations.id, orgId)))),
  ].map((r) => r.id);
  return ids.filter((id) => !elsewhere.includes(id));
}

/** Deletes the rows, in one transaction. False when the account was reopened or already erased. */
async function eraseRows(orgId: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId)).limit(1).for("update");
    if (!org?.closedAt || org.erasedAt || org.suspendedAt) return false;

    const siteIds = (await tx.select({ id: sites.id }).from(sites).where(eq(sites.orgId, orgId))).map((s) => s.id);
    const signIns = await signInsToDelete(tx, orgId, siteIds);

    /**
     * An order outlives the store it was placed in, holding a shopper's name and
     * address, so the ones from stores deleted earlier are found by the sale or
     * the email that names both them and this organization.
     */
    const theirs = (or(
      siteIds.length ? inArray(orders.siteId, siteIds) : undefined,
      inArray(orders.id, tx.select({ id: usageRecords.orderId }).from(usageRecords).where(and(eq(usageRecords.orgId, orgId), isNotNull(usageRecords.orderId)))),
      inArray(orders.id, tx.select({ id: emailDeliveries.orderId }).from(emailDeliveries).where(and(eq(emailDeliveries.orgId, orgId), isNotNull(emailDeliveries.orderId)))),
    ) as SQL);
    const orderIds = tx.select({ id: orders.id }).from(orders).where(theirs);

    // Webhook bodies carry shoppers' names and addresses. The event ids stay: they are what stops a replay.
    const [stripe] = await tx.select({ config: integrations.config }).from(integrations).where(and(eq(integrations.orgId, orgId), eq(integrations.provider, "stripe")));
    const accounts = [stripe?.config.accountId, stripe?.config.managedAccountId].filter((a): a is string => !!a);
    if (accounts.length) await tx.update(stripeWebhookEvents).set({ payload: {} }).where(inArray(stripeWebhookEvents.stripeAccount, accounts));
    if (org.stripeCustomerId) {
      await tx
        .update(stripeWebhookEvents)
        .set({ payload: {} })
        .where(and(isNull(stripeWebhookEvents.stripeAccount), sql`${stripeWebhookEvents.payload}->'data'->'object'->>'customer' = ${org.stripeCustomerId}`));
    }

    // These name an order line, a tier or a file, and nothing clears that by itself.
    await tx.delete(licenceKeys).where(eq(licenceKeys.orgId, orgId));
    await tx.delete(downloadGrants).where(inArray(downloadGrants.orderId, orderIds));
    if (siteIds.length) {
      await tx.delete(blogPosts).where(inArray(blogPosts.siteId, siteIds));
      await tx.delete(siteDocuments).where(inArray(siteDocuments.siteId, siteIds));
    }
    await tx.delete(orders).where(theirs);
    await tx.delete(sites).where(eq(sites.orgId, orgId));
    for (const table of [
      agentProposals, agentUsage, agentSessions, downloadEvents, digitalAssets, fileUploads,
      emailDeliveries, emailSuppressions, emailIdentities, readinessIssueStates, readinessSnapshots,
      dunningNotices, t12NetSales, apiTokens, disputes, integrations, actionInvocations, staff,
    ]) {
      await tx.delete(table).where(eq(table.orgId, orgId));
    }
    if (signIns.length) {
      await tx.delete(mfaRecoveryCodes).where(inArray(mfaRecoveryCodes.userId, signIns));
      await deleteSignIns(tx, signIns);
    }

    // The screenshots went with the files.
    await tx.update(themeListings).set({ previewImages: [], updatedAt: now }).where(eq(themeListings.orgId, orgId));
    await tx
      .update(organizations)
      .set({
        name: "Closed account",
        slug: `closed-${orgId}`,
        ownerId: "",
        billingEmail: "",
        billingAddress: null,
        enterpriseTerms: null,
        planId: "starter",
        planGivenAt: null,
        stripeSubscriptionId: null,
        subscriptionStatus: org.subscriptionStatus ? "canceled" : null,
        subscriptionInterval: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt: null,
        cancelAtPeriodEnd: false,
        pastDueSince: null,
        closedBy: null,
        erasedAt: now,
        updatedAt: now,
      })
      .where(eq(organizations.id, orgId));
    return true;
  });
}

/** One run's time for starting another account; what is left goes the next night. */
const RUN_BUDGET_MS = 200_000;

export type ErasureSweepResult = { due: number; erased: number; waiting: number; problems: string[] };

/**
 * Erases every closed account whose time is up. A suspended one waits: Markii's
 * hold may be about the very records this would delete.
 *
 * A direct write rather than a registry action, like the other nightly clean-ups:
 * the audit log is one of the things it deletes. It never decides who: the
 * owner did, with a fresh second factor, a month before.
 */
export async function sweepClosedAccounts(
  now: Date = new Date(),
  opts: { onlyOrgId?: string; clock?: () => number } = {},
): Promise<ErasureSweepResult> {
  const clock = opts.clock ?? Date.now;
  const start = clock();
  const due = await db
    .select()
    .from(organizations)
    .where(
      and(
        lte(organizations.closedAt, new Date(now.getTime() - CLOSED_FOR_DAYS * DAY_MS)),
        isNull(organizations.erasedAt),
        isNull(organizations.suspendedAt),
        opts.onlyOrgId ? eq(organizations.id, opts.onlyOrgId) : undefined,
      ),
    )
    .orderBy(asc(organizations.closedAt))
    .limit(100);

  const result: ErasureSweepResult = { due: due.length, erased: 0, waiting: 0, problems: [] };
  for (const org of due) {
    if (clock() - start > RUN_BUDGET_MS) {
      result.waiting++;
      continue;
    }
    try {
      const [stripe] = await db.select({ config: integrations.config }).from(integrations).where(and(eq(integrations.orgId, org.id), eq(integrations.provider, "stripe")));
      const [owner] = await db.select({ email: staff.email }).from(staff).where(and(eq(staff.orgId, org.id), eq(staff.userId, org.ownerId))).limit(1);
      const giveUp = now.getTime() - org.closedAt!.getTime() >= GIVE_UP_AFTER_DAYS * DAY_MS;
      const problems = await releaseOutside(org, giveUp);
      result.problems.push(...problems.map((p) => `${org.id}: ${p}${giveUp ? " (deleted anyway; this is left over)" : ""}`));
      if ((problems.length > 0 && !giveUp) || !(await eraseRows(org.id, now))) {
        result.waiting++;
        continue;
      }
      result.erased++;
      if (stripe?.config.managedAccountId) {
        // Markii opened this Stripe account, and its owner's dashboard for it is gone.
        result.problems.push(`${org.id}: check that Stripe account ${stripe.config.managedAccountId} has paid out its balance.`);
      }
      const mail = accountErased({ orgName: org.name, supportAddress: SUPPORT_ADDRESS });
      for (const to of new Set([org.billingEmail, owner?.email].filter((e): e is string => !!e))) await sendPlatformMail({ to, ...mail });
    } catch (e) {
      console.error(`[account-erasure] ${org.id}`, e);
      result.waiting++;
      result.problems.push(`${org.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (result.problems.length > 0) {
    const text = ["Deleting closed accounts needs a look:", "", ...result.problems].join("\n");
    const html = `<pre>${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</pre>`;
    await sendPlatformMail({ to: signupReviewRecipient(), subject: "Closed accounts: something needs a look", html, text });
  }
  return result;
}
