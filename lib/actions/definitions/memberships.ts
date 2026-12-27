import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { ApiError, conflict, notFound, slugify } from "../../api";
import {
  customerMemberships,
  customers,
  membershipTiers,
  products,
  sites,
} from "../../db";
import { accessEndsAt, contentGatedByTier, extendedEndsAt, membershipStatus } from "../../commerce/memberships";
import { endRenewals } from "../../commerce/membership-renewals";
import { newAddress } from "../../queries";
import { ownSites, siteScope } from "../../tenancy";
import { patchInverse } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * Membership actions (§18.9).
 *
 * Granting access is a **merchant** decision, so every one of these is
 * `commerce.write` and none of them is reachable by a shopper — a shopper gets a
 * membership by buying a product that grants one, which happens inside order
 * completion, not through this registry.
 */

async function ownedTier(ctx: ActionContext, id: number) {
  if (!ctx.actor.orgId) throw notFound("Membership tier");
  const [row] = await ctx.db
    .select()
    .from(membershipTiers)
    .where(and(eq(membershipTiers.id, id), siteScope(ctx.actor.orgId, membershipTiers.siteId)))
    .limit(1);
  if (!row) throw notFound("Membership tier");
  return row;
}

async function ownedCustomer(ctx: ActionContext, id: number) {
  if (!ctx.actor.orgId) throw notFound("Customer");
  const [row] = await ctx.db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), siteScope(ctx.actor.orgId, customers.siteId)))
    .limit(1);
  if (!row) throw notFound("Customer");
  return row;
}

/** Days a member whose renewal is unpaid keeps access (D74). */
const graceDays = z.number().int().min(0).max(30);

export const createTier = defineAction({
  id: "memberships.createTier",
  description:
    "Create a membership tier for a store. Products can then require this tier (only members may " +
    "view or buy them) or grant it (buying confers membership).",
  input: z
    .object({
      siteId: z.number().int().positive(),
      name: z.string().min(1).max(120),
      handle: z.string().min(1).max(120).optional(),
      description: z.string().max(2000).nullish(),
      graceDays: graceDays.optional(),
    })
    .strict(),
  permission: "commerce.write",
  riskTier: "low",
  undoable: false,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Site");
    const [site] = await ctx.db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(ctx.actor.orgId)))
      .limit(1);
    if (!site) throw notFound("Site");

    const handle = input.handle ? slugify(input.handle, "tier") : await newAddress("tier", site.id, input.name, ctx.db);

    const [existing] = input.handle
      ? await ctx.db
          .select({ id: membershipTiers.id })
          .from(membershipTiers)
          .where(and(eq(membershipTiers.siteId, site.id), eq(membershipTiers.handle, handle)))
          .limit(1)
      : [];
    if (existing) throw conflict(`A tier with the handle "${handle}" already exists.`);

    const [row] = await ctx.db
      .insert(membershipTiers)
      .values({
        siteId: site.id,
        name: input.name,
        handle,
        description: input.description ?? null,
        ...(input.graceDays !== undefined ? { graceDays: input.graceDays } : {}),
      })
      .returning();

    ctx.recordDiff({
      entity: "membership_tier",
      entityId: String(row.id),
      path: "name",
      before: null,
      after: row.name,
    });

    return row;
  },
});

export const updateTier = defineAction({
  id: "memberships.updateTier",
  description:
    "Rename a membership tier, or change its description or its grace days: how many days (0 to 30) a member " +
    "whose renewal payment is still owed keeps access after the period they paid for. Applies to every member " +
    "of the tier at once.",
  input: z
    .object({
      tierId: z.number().int().positive(),
      name: z.string().min(1).max(120).optional(),
      description: z.string().max(2000).nullish(),
      graceDays: graceDays.optional(),
    })
    .strict(),
  permission: "commerce.write",
  riskTier: "low",
  undoable: true,
  inverse: patchInverse({ actionId: "memberships.updateTier", idField: "tierId" }),
  async run({ tierId, ...patch }, ctx) {
    const tier = await ownedTier(ctx, tierId);

    /**
     * The handle is deliberately not editable. It is the stable identifier a
     * merchant may have put in storefront copy or a link, and renaming it would
     * break those silently while looking like a cosmetic edit.
     */
    const [row] = await ctx.db
      .update(membershipTiers)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description ?? null } : {}),
        ...(patch.graceDays !== undefined ? { graceDays: patch.graceDays } : {}),
        updatedAt: new Date(),
      })
      .where(eq(membershipTiers.id, tier.id))
      .returning();

    /**
     * Every editable field is recorded. Only `name` was, until undo was built
     * — so a description edit produced an invocation with an empty diff, which
     * is indistinguishable from one that changed nothing and left the action's
     * `undoable: true` with nothing to act on.
     */
    if (patch.name !== undefined && patch.name !== tier.name) {
      ctx.recordDiff({
        entity: "membership_tier",
        entityId: String(tier.id),
        path: "name",
        before: tier.name,
        after: patch.name,
      });
    }
    if (patch.description !== undefined && (patch.description ?? null) !== tier.description) {
      ctx.recordDiff({
        entity: "membership_tier",
        entityId: String(tier.id),
        path: "description",
        before: tier.description,
        after: patch.description ?? null,
      });
    }
    if (patch.graceDays !== undefined && patch.graceDays !== tier.graceDays) {
      ctx.recordDiff({
        entity: "membership_tier",
        entityId: String(tier.id),
        path: "graceDays",
        before: tier.graceDays,
        after: patch.graceDays,
      });
    }

    return row;
  },
});

export const deleteTier = defineAction({
  id: "memberships.deleteTier",
  description:
    "Delete a membership tier. Every membership in it is deleted with it, and any product that " +
    "required it becomes visible to everyone. Refused while a blog post or page is members-only " +
    "for it — make those public or move them to another tier first.",
  input: z.object({ tierId: z.number().int().positive() }).strict(),
  permission: "commerce.write",
  /**
   * High, and not because of the row count. `products.requires_tier_id` is
   * `on delete set null`, so deleting a tier **ungates every product behind
   * it** — paid-for content silently becomes public, and nothing errors.
   */
  riskTier: "high",
  undoable: false,
  async run(input, ctx) {
    const tier = await ownedTier(ctx, input.tierId);

    /**
     * Content is refused rather than ungated. A product's details were public
     * all along and only buying it was gated; a members-only post's body is the
     * paid thing itself, and publishing it to everyone is not a side effect to
     * report afterwards. The foreign keys hold the same line in the database.
     */
    const content = await contentGatedByTier(tier.id, ctx.db);
    if (content.posts > 0 || content.pages > 0) {
      throw new ApiError(
        "CONFLICT",
        409,
        `${tier.name} still gates ${content.posts} post(s) and ${content.pages} page(s). Make them public or give them another tier first.`,
        { reason: "tier_gates_content", ...content },
      );
    }

    const gated = await ctx.db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.requiresTierId, tier.id));

    const members = await ctx.db
      .select({ id: customerMemberships.id })
      .from(customerMemberships)
      .where(eq(customerMemberships.tierId, tier.id));

    /** Before the delete: the cascade takes the subscription ids with it. */
    const { renewalsEnded } = await endRenewals(ctx.actor.orgId!, { tierId: tier.id }, ctx);

    await ctx.db.delete(membershipTiers).where(eq(membershipTiers.id, tier.id));

    ctx.recordDiff({
      entity: "membership_tier",
      entityId: String(tier.id),
      path: "name",
      before: tier.name,
      after: null,
    });

    return {
      deleted: true,
      id: tier.id,
      /** Stated so the caller can warn rather than discover it afterwards. */
      productsUngated: gated.length,
      membershipsRemoved: members.length,
      renewalsEnded,
    };
  },
});

export const grantMembership = defineAction({
  id: "memberships.grant",
  description:
    "Give a customer a membership, or extend one they already hold. Duration is in days; omit it " +
    "for a membership that never expires. Extending starts from their current expiry, so renewing " +
    "early does not forfeit unused time.",
  input: z
    .object({
      customerId: z.number().int().positive(),
      tierId: z.number().int().positive(),
      durationDays: z.number().int().positive().max(3650).nullish(),
    })
    .strict(),
  permission: "commerce.write",
  riskTier: "medium",
  undoable: true,
  /**
   * Only a grant that **created** the membership can be undone, and then by
   * revoking it. An *extension* cannot: putting the previous `endsAt` back
   * needs a way to set an expiry directly, and this action only ever extends
   * from the current one. Revoking instead would end access the merchant never
   * asked to end, so the extension case is refused rather than approximated.
   */
  inverse: (recorded) => {
    const original = recorded.input as { customerId?: number; tierId?: number } | null;
    if (!original?.customerId || !original.tierId) return null;
    if (!recorded.diff.some((d) => d.path === "granted")) return null;
    return {
      actionId: "memberships.revoke",
      input: { customerId: original.customerId, tierId: original.tierId },
      /** The membership row's own guards decide; there is no shared path to compare. */
      conflictCheck: "none" as const,
    };
  },
  async run(input, ctx) {
    const customer = await ownedCustomer(ctx, input.customerId);
    const tier = await ownedTier(ctx, input.tierId);

    /**
     * Both belong to the caller's org, but not necessarily to the *same store*.
     * A tier gates one store's catalog and a customer belongs to one store, so
     * granting across them would produce a membership that can never be used.
     */
    if (tier.siteId !== customer.siteId) {
      throw conflict("That tier belongs to a different store than the customer.");
    }

    const [current] = await ctx.db
      .select()
      .from(customerMemberships)
      .where(
        and(
          eq(customerMemberships.customerId, customer.id),
          eq(customerMemberships.tierId, tier.id),
        ),
      )
      .limit(1);

    const now = new Date();
    const endsAt = extendedEndsAt(current ?? null, input.durationDays ?? null, now);

    const [row] = await ctx.db
      .insert(customerMemberships)
      .values({
        customerId: customer.id,
        tierId: tier.id,
        startsAt: now,
        endsAt,
        source: "manual",
        orderId: null,
      })
      .onConflictDoUpdate({
        target: [customerMemberships.customerId, customerMemberships.tierId],
        set: {
          endsAt,
          // Granting again is how a merchant reverses a revocation.
          revokedAt: null,
          /**
           * After a revocation this time is the merchant's own gift, so
           * refunding the old order must not take it back.
           */
          ...(current?.revokedAt ? { source: "manual" as const, orderId: null } : {}),
          updatedAt: now,
        },
      })
      .returning();

    /**
     * Whether this **created** the membership is recorded separately, because
     * `endsAt: null` cannot answer it: null is both "no membership existed" and
     * "one existed and never expires". Undo has to tell those apart — revoking
     * on the second would take away access this call did not grant.
     */
    if (!current) {
      ctx.recordDiff({
        entity: "customer_membership",
        entityId: String(row.id),
        path: "granted",
        before: null,
        after: tier.handle,
      });
    }
    ctx.recordDiff({
      entity: "customer_membership",
      entityId: String(row.id),
      path: "endsAt",
      before: current?.endsAt?.toISOString() ?? null,
      after: endsAt?.toISOString() ?? null,
    });

    const renews =
      Boolean(row.stripeSubscriptionId) && row.renewalCanceledAt === null;
    return {
      id: row.id,
      tier: { id: tier.id, name: tier.name, handle: tier.handle },
      status: membershipStatus({ ...row, graceDays: tier.graceDays }, now),
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      source: row.source,
      orderId: row.orderId,
      createdAt: row.createdAt.toISOString(),
      renews,
      renewalCanceledAt: row.renewalCanceledAt?.toISOString() ?? null,
      renewalFailedAt: renews ? (row.renewalFailedAt?.toISOString() ?? null) : null,
      accessEndsAt: accessEndsAt({ ...row, graceDays: tier.graceDays })?.toISOString() ?? null,
      cancellable: renews,
    };
  },
});

export const revokeMembership = defineAction({
  id: "memberships.revoke",
  description:
    "End a customer's membership now. Their access stops immediately and a recurring membership is " +
    "cancelled at Stripe, so they are not charged again; nothing already paid is refunded. The " +
    "record is kept so the history still shows they held it.",
  input: z
    .object({
      customerId: z.number().int().positive(),
      tierId: z.number().int().positive(),
    })
    .strict(),
  permission: "commerce.write",
  /**
   * Medium rather than high: it takes access away from one person and a grant
   * puts it straight back, unlike `deleteTier`, which ungates a whole catalog.
   * A grant does not restart a subscription this ended; the shopper buys again.
   */
  riskTier: "medium",
  /**
   * **Not undoable, despite what this said before undo existed.** Revoking sets
   * `revokedAt` and leaves `endsAt` intact, so the information is all still
   * there — but no action can clear that column. `memberships.grant` would
   * re-grant with a *newly computed* expiry, handing back a different
   * membership from the one that was taken away, which is worse than telling
   * the merchant to grant it again themselves. The honest fix is a
   * `memberships.unrevoke` action; until that exists this stays false.
   */
  undoable: false,
  async run(input, ctx) {
    const customer = await ownedCustomer(ctx, input.customerId);
    const tier = await ownedTier(ctx, input.tierId);

    const [current] = await ctx.db
      .select()
      .from(customerMemberships)
      .where(
        and(
          eq(customerMemberships.customerId, customer.id),
          eq(customerMemberships.tierId, tier.id),
        ),
      )
      .limit(1);
    if (!current) throw notFound("Membership");

    /**
     * Ahead of the already-revoked answer below, so revoking again also repairs
     * a membership revoked before this existed and still being charged for.
     */
    const { renewalsEnded } = await endRenewals(ctx.actor.orgId!, { membershipId: current.id }, ctx);

    const now = new Date();
    if (renewalsEnded > 0) {
      current.renewalCanceledAt = now;
      ctx.recordDiff({
        entity: "customer_membership",
        entityId: String(current.id),
        path: "renewalCanceledAt",
        before: null,
        after: now.toISOString(),
      });
    }
    const serialize = (
      row: typeof current,
      alreadyRevoked: boolean,
    ) => {
      const renews =
        Boolean(row.stripeSubscriptionId) && row.renewalCanceledAt === null;
      return {
        id: row.id,
        tier: { id: tier.id, name: tier.name, handle: tier.handle },
        status: membershipStatus({ ...row, graceDays: tier.graceDays }, now),
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
        source: row.source,
        orderId: row.orderId,
        createdAt: row.createdAt.toISOString(),
        renews,
        renewalCanceledAt: row.renewalCanceledAt?.toISOString() ?? null,
        renewalFailedAt: renews ? (row.renewalFailedAt?.toISOString() ?? null) : null,
        accessEndsAt: accessEndsAt({ ...row, graceDays: tier.graceDays })?.toISOString() ?? null,
        cancellable: renews,
        alreadyRevoked,
      };
    };

    if (membershipStatus({ ...current, graceDays: tier.graceDays }, now) === "revoked") {
      // Already revoked: re-stamping would move the date and misreport when
      // access actually ended.
      return serialize(current, true);
    }

    const [row] = await ctx.db
      .update(customerMemberships)
      .set({ revokedAt: now, renewalCanceledAt: current.renewalCanceledAt, updatedAt: now })
      .where(eq(customerMemberships.id, current.id))
      .returning();

    ctx.recordDiff({
      entity: "customer_membership",
      entityId: String(current.id),
      path: "revokedAt",
      before: null,
      after: now.toISOString(),
    });

    return serialize(row, false);
  },
});
