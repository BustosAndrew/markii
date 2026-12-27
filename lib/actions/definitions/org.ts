import { and, count, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { SUPPORT_ADDRESS } from "../../account/closure";
import { ApiError, conflict, forbidden, notFound } from "../../api";
import { isOrgOwner } from "../../auth/permissions";
import { serializeOrg, serializeStaff } from "../../auth/serialize";
import { accountStanding, eraseDate, serializeStanding } from "../../billing/standing";
import { billingConfigured, syncCustomerBillingDetails } from "../../billing/stripe-billing";
import { yearStart } from "../../billing/fees";
import { previousPeriod } from "../../billing/meter";
import { syncMembershipCollection } from "../../commerce/membership-holds";
import { customerMemberships, customers, orders, organizations, products, sites, staff, usageRecords } from "../../db";
import { sendPlatformMail } from "../../email";
import { accountClosed } from "../../email/templates/account-closure";
import { ownershipMoved } from "../../email/templates/ownership";
import { getIntegration } from "../../integrations";
import { beforeByPath } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";
import { setCancellation } from "./billing";

/** The organization's own details (§16). A plain route until D65, so none of it was audited. */

export const orgProfileSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  /** Where Markii sends new-order emails and account notices, and the email on the Stripe customer. */
  billingEmail: z.email().max(255).optional(),
  /** ISO 4217. Uppercased on write so the minor-unit exponent lookup is stable (D31). */
  currency: z.string().length(3).regex(/^[A-Za-z]{3}$/).optional(),
  country: z.string().length(2).regex(/^[A-Za-z]{2}$/).optional(),
});

export const updateProfile = defineAction({
  id: "org.updateProfile",
  description:
    "Change the organization's name, billing email, currency (three letters) or country (two letters). " +
    "Only the fields supplied change. The currency is what the yearly sales threshold is counted in, and cannot change " +
    "once there are sales this year. The plan is not here; that is billing.changePlan.",
  input: orgProfileSchema.strict(),
  permission: "org.write",
  riskTier: "medium",
  orgWide: true,
  /** The address invoices go to is fixed here, so an unpaid bill must not lock it. */
  openOnBillingHold: true,
  undoable: true,
  inverse(recorded) {
    const before = Object.fromEntries(beforeByPath(recorded.diff));
    // A country that was never set cannot be put back to unset.
    if (Object.keys(before).length === 0 || Object.values(before).some((v) => v == null)) return null;
    return { actionId: "org.updateProfile", input: before };
  },
  async run(input, ctx) {
    const orgId = ctx.actor.orgId;
    if (!orgId) throw notFound("Organization");
    const [org] = await ctx.db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw notFound("Organization");

    const next = {
      ...input,
      ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
      ...(input.country ? { country: input.country.toUpperCase() } : {}),
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (key) => next[key] !== undefined && next[key] !== org[key],
    );
    if (changed.length === 0) return serializeOrg(org);
    if (changed.includes("currency")) await assertCurrencyCanChange(ctx, org);
    for (const path of changed) {
      ctx.recordDiff({ entity: "organization", entityId: org.id, path, before: org[path] ?? null, after: next[path] });
    }
    const [row] = await ctx.db
      .update(organizations)
      .set({ ...Object.fromEntries(changed.map((key) => [key, next[key]])), updatedAt: new Date() })
      .where(eq(organizations.id, orgId))
      .returning();

    /**
     * Stripe holds its own copy, and would go on writing to the old address.
     * Inside `run`, as in `billing.updateBillingAddress`: if Stripe does not
     * answer, nothing is saved and the merchant is told. A 404 means the
     * customer is gone, so there is no copy to correct.
     */
    if (changed.includes("billingEmail") && row.stripeCustomerId && !ctx.dryRun && billingConfigured()) {
      const synced = await syncCustomerBillingDetails({
        customerId: row.stripeCustomerId,
        name: row.name,
        email: row.billingEmail,
        address: row.billingAddress,
      });
      if (!synced.ok && synced.status !== 404) {
        throw new ApiError("UPSTREAM_ERROR", 502, "Stripe could not be updated, so the billing email was not changed. Try again in a moment.");
      }
    }
    return serializeOrg(row);
  },
});

/**
 * The currency an account's yearly threshold and Markii's fee are counted in can
 * change only while there is nothing counted in the old one (D131). Nothing here
 * converts, so the year's sales would drop out of the count and the threshold
 * would start again from nothing. In January, December may not be billed yet.
 */
async function assertCurrencyCanChange(ctx: ActionContext, org: { id: string; currency: string }): Promise<void> {
  const now = new Date();
  const from = new Date(Math.min(yearStart(now).getTime(), previousPeriod(now).start.getTime()));
  const [sold] = await ctx.db
    .select({ id: usageRecords.id })
    .from(usageRecords)
    .where(and(eq(usageRecords.orgId, org.id), eq(usageRecords.environment, "production"), gte(usageRecords.occurredAt, from)))
    .limit(1);
  if (!sold) return;
  throw conflict(
    `This account's sales are counted in ${org.currency}, and there are sales this year or last month. Changing the ` +
      "currency would drop them from the count that decides Markii's sales fee. It can be changed at the start of a " +
      "year, before the first sale, once December has been billed. Your products can be priced in any currency without this.",
  );
}

/** Closing, reopening and handing on the account belong to the owner alone, and no role or token stands in for them. */
async function ownOrg(ctx: ActionContext) {
  if (!ctx.actor.orgId) throw notFound("Organization");
  const [org] = await ctx.db.select().from(organizations).where(eq(organizations.id, ctx.actor.orgId)).limit(1);
  if (!org) throw notFound("Organization");
  if (ctx.actor.type !== "user" || !isOrgOwner(org, ctx.actor.id)) throw forbidden("Only the account's owner can do this.");
  return org;
}

export const transferOwnership = defineAction({
  id: "org.transferOwnership",
  description:
    "Make another member of the team the account's owner. The person who was the owner becomes an administrator. It " +
    "takes effect at once and only the new owner can hand it back. Only the owner can do this. The billing email, the " +
    "plan and the connected payment accounts stay as they are.",
  input: z.object({ memberId: z.string().min(1).max(64) }).strict(),
  permission: "org.write",
  riskTier: "high",
  requiresStepUp: true,
  orgWide: true,
  /** Selling a store, or leaving it to a partner, must not need a plan first. */
  openOnBillingHold: true,
  /** The person who could undo it is no longer the owner. */
  undoable: false,
  async run(input, ctx) {
    const org = await ownOrg(ctx);
    const inOrg = eq(staff.orgId, org.id);
    const [member] = await ctx.db.select().from(staff).where(and(eq(staff.id, input.memberId), inOrg)).limit(1);
    if (!member) throw notFound("Staff member");
    if (member.userId === org.ownerId) throw conflict("They are already the owner.");
    if (member.status !== "active" || !member.userId) {
      throw conflict(
        member.status === "invited"
          ? `${member.email} has not accepted their invitation yet. They can become the owner once they join.`
          : `${member.email} is disabled. Enable them first.`,
      );
    }

    /**
     * The organization first, on the condition that it is still the caller's, so
     * two transfers at once cannot both go through. Then each person, on the
     * condition that they still are who was read above.
     */
    const moved = await ctx.db
      .update(organizations)
      .set({ ownerId: member.userId, updatedAt: new Date() })
      .where(and(eq(organizations.id, org.id), eq(organizations.ownerId, org.ownerId)))
      .returning({ id: organizations.id });
    const [before] = await ctx.db
      .update(staff)
      .set({ role: "administrator" })
      .where(and(inOrg, eq(staff.userId, org.ownerId)))
      .returning();
    /** Every store: an owner limited to some of them could not run the account. */
    const [owner] = await ctx.db
      .update(staff)
      .set({ role: "owner", storeIds: "all" })
      .where(and(eq(staff.id, member.id), inOrg, eq(staff.status, "active"), eq(staff.userId, member.userId)))
      .returning();
    if (moved.length === 0 || !before || !owner) throw conflict("The team has just changed. Reload the page and try again.");

    ctx.recordDiff({ entity: "organization", entityId: org.id, path: "ownerId", before: org.ownerId, after: owner.userId });
    ctx.recordDiff({ entity: "staff", entityId: owner.id, path: "role", before: member.role, after: "owner" });
    if (member.storeIds !== "all") {
      ctx.recordDiff({ entity: "staff", entityId: owner.id, path: "storeIds", before: member.storeIds, after: "all" });
    }
    ctx.recordDiff({ entity: "staff", entityId: before.id, path: "role", before: "owner", after: "administrator" });

    ctx.effect("email both people that the owner changed", async () => {
      const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
      const mail = ownershipMoved({
        orgName: org.name,
        previousOwner: before.email,
        newOwner: owner.email,
        teamUrl: `${base}/dashboard/settings/team`,
        supportAddress: SUPPORT_ADDRESS,
      });
      for (const to of new Set([before.email, owner.email, org.billingEmail].filter((e): e is string => !!e))) {
        const sent = await sendPlatformMail({ to, ...mail });
        if (!sent.sent) console.error(`[org.transferOwnership] ${org.id}: notice not sent: ${sent.reason}`);
      }
    });
    return { owner: serializeStaff(owner), previousOwner: serializeStaff(before) };
  },
});

/** What closing the account affects, shown before the owner confirms. */
export type AccountClosureImpact = {
  stores: number;
  products: number;
  customers: number;
  orders: number;
  /** Shoppers whose membership payments pause now, and are cancelled when the account is deleted. */
  renewingMemberships: number;
  /** ISO. When a paid plan runs out, or null when there is none. It is not refunded. */
  planEndsAt: string | null;
  /** Markii opened a Stripe account for them: its balance has to be paid out before the account is deleted. */
  managedPayments: boolean;
};

export const closeAccount = defineAction({
  id: "org.close",
  description:
    "Close the whole account. Every store goes offline at once, renewing memberships pause, and the Markii plan stops " +
    "renewing. Nothing is deleted for 30 days, in which the owner can reopen it with org.reopen; then everything is " +
    "deleted for good. Only the owner can do this. A dry run counts what is affected and changes nothing.",
  input: z.object({}).strict(),
  permission: "org.write",
  riskTier: "high",
  requiresStepUp: true,
  orgWide: true,
  /** Leaving must not need a plan first. */
  openOnBillingHold: true,
  undoable: false,
  async run(_input, ctx) {
    const org = await ownOrg(ctx);
    if (org.closedAt) throw conflict("This account is already closed.");

    const theirs = ctx.db.select({ id: sites.id }).from(sites).where(eq(sites.orgId, org.id));
    const n = { n: count() };
    const [[s], [p], [c], [o], [m]] = [
      await ctx.db.select(n).from(sites).where(eq(sites.orgId, org.id)),
      await ctx.db.select(n).from(products).where(inArray(products.siteId, theirs)),
      await ctx.db.select(n).from(customers).where(inArray(customers.siteId, theirs)),
      await ctx.db.select(n).from(orders).where(inArray(orders.siteId, theirs)),
      await ctx.db
        .select(n)
        .from(customerMemberships)
        .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
        .where(
          and(
            inArray(customers.siteId, theirs),
            isNotNull(customerMemberships.stripeSubscriptionId),
            isNull(customerMemberships.renewalCanceledAt),
            isNull(customerMemberships.revokedAt),
          ),
        ),
    ];

    /**
     * First, so that if Stripe does not answer nothing is closed: an account
     * that looks closed must not go on being charged.
     */
    const plan = org.stripeSubscriptionId
      ? org.cancelAtPeriodEnd
        ? { endsAt: org.currentPeriodEnd?.toISOString() ?? null }
        : await setCancellation.run({ cancelAtPeriodEnd: true }, ctx)
      : null;

    const [owner] = await ctx.db
      .select({ email: staff.email })
      .from(staff)
      .where(and(eq(staff.orgId, org.id), eq(staff.userId, org.ownerId)))
      .limit(1);
    const now = new Date();
    const eraseAt = eraseDate(now);
    const impact: AccountClosureImpact = {
      stores: s.n,
      products: p.n,
      customers: c.n,
      orders: o.n,
      renewingMemberships: m.n,
      planEndsAt: plan?.endsAt ?? null,
      managedPayments: Boolean((await getIntegration(org.id, "stripe", ctx.db))?.config.managedAccountId),
    };
    ctx.recordDiff({ entity: "organization", entityId: org.id, path: "closedAt", before: null, after: now.toISOString() });
    if (ctx.dryRun) return { closed: false, eraseAt: eraseAt.toISOString(), impact };

    await ctx.db.update(organizations).set({ closedAt: now, closedBy: ctx.actor.id, updatedAt: now }).where(eq(organizations.id, org.id));

    ctx.effect("pause the memberships shoppers pay for", async () => {
      const held = await syncMembershipCollection(org.id);
      // Any missed here is paused when Stripe next tries to bill it (`invoice.created`).
      if (held.failed) console.error(`[org.close] ${org.id}: ${held.failed} memberships not paused yet: ${held.problems[0]}`);
    });
    ctx.effect("email the owner how to reopen it", async () => {
      const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
      const mail = accountClosed({
        orgName: org.name,
        eraseOn: eraseAt.toISOString().slice(0, 10),
        planEndsOn: impact.planEndsAt?.slice(0, 10) ?? null,
        accountUrl: `${base}/dashboard/settings/account`,
        supportAddress: SUPPORT_ADDRESS,
      });
      for (const to of new Set([org.billingEmail, owner?.email].filter((e): e is string => !!e))) {
        const sent = await sendPlatformMail({ to, ...mail });
        if (!sent.sent) console.error(`[org.close] ${org.id}: notice not sent: ${sent.reason}`);
      }
    });
    return { closed: true, eraseAt: eraseAt.toISOString(), impact };
  },
});

export const reopenAccount = defineAction({
  id: "org.reopen",
  description:
    "Reopen an account its owner closed, before it is deleted. Stores come back as they were and memberships resume. The " +
    "Markii plan still ends when its period does, unless it is kept with billing.setCancellation. Only the owner can do this.",
  input: z.object({}).strict(),
  permission: "org.write",
  riskTier: "medium",
  orgWide: true,
  openOnBillingHold: true,
  undoable: false,
  async run(_input, ctx) {
    const org = await ownOrg(ctx);
    if (!org.closedAt) throw conflict("This account is not closed.");
    // Past the date the nightly job may already have ended memberships and deleted files.
    if (org.erasedAt || eraseDate(org.closedAt) <= new Date()) {
      throw conflict(`The time to reopen this account has passed. Write to ${SUPPORT_ADDRESS} if you need help.`);
    }
    ctx.recordDiff({ entity: "organization", entityId: org.id, path: "closedAt", before: org.closedAt.toISOString(), after: null });
    await ctx.db.update(organizations).set({ closedAt: null, closedBy: null, updatedAt: new Date() }).where(eq(organizations.id, org.id));
    ctx.effect("resume the memberships shoppers pay for", async () => {
      const resumed = await syncMembershipCollection(org.id);
      if (resumed.failed) console.error(`[org.reopen] ${org.id}: ${resumed.failed} memberships not resumed: ${resumed.problems[0]}`);
    });
    return {
      reopened: true,
      standing: serializeStanding(accountStanding({ ...org, closedAt: null })),
      /** The plan was set to end when the account closed, and still does unless they keep it in Billing. */
      planEndsAt: org.stripeSubscriptionId && org.cancelAtPeriodEnd ? (org.currentPeriodEnd?.toISOString() ?? null) : null,
    };
  },
});
