import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { ApiError, conflict, forbidden, notFound } from "../../api";
import { removeAllMfaFactors } from "../../auth/admin";
import { resolvePlatformTax } from "../../billing/platform-tax";
import {
  cancelSubscriptionNow,
  changeSubscriptionPrice,
  resolveEnterprisePrice,
  retrieveSubscription,
} from "../../billing/stripe-billing";
import { inDunningStatus } from "../../billing/dunning";
import { FLOOR_PLAN, mirrorCancellation, mirrorSubscription, statusGrantsPlan } from "../../billing/mirror";
import { accountStanding, storefrontHeld } from "../../billing/standing";
import { syncMembershipCollection } from "../../commerce/membership-holds";
import { revokeAllUserSessions } from "../../auth/sessions";
import { mfaRecoveryCodes, organizations, PLAN_IDS, sql, staff, themeListings, type Organization } from "../../db";
import { sendPlatformMail } from "../../email";
import { mfaReset } from "../../email/templates/mfa-reset";
import { MAX_CART_DAYS, MIN_CART_DAYS } from "../../retention";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";
import { setCancellation } from "./billing";

/**
 * Platform actions (G12) — what a Markii operator may do to a merchant's org.
 *
 * Registry actions like every other mutation (§22 rule 1), so they get the
 * same validation, step-up, audit and dry-run as a merchant's own — and so a
 * merchant's audit log shows "Markii operator suspended this organization"
 * next to their own history, which is the honest place for it. Held behind
 * `platform.operate`, which no staff role can hold (`PLATFORM_PERMISSIONS`).
 *
 * `riskTier: "high"` and `requiresStepUp: true` both apply: removing a store
 * from the internet is the most consequential thing this registry can do, and
 * an operator is a person on a session who can produce a fresh factor. The
 * human-approval gate (rule 3) refuses non-human actors, which no operator is.
 */

async function targetOrg(ctx: ActionContext) {
  // The operator's actor carries the *target* org (see `operatorActorFor`).
  if (ctx.actor.type !== "operator") throw forbidden("Only a platform operator may do this.");
  if (!ctx.actor.orgId) throw notFound("Organization");
  const [org] = await ctx.db
    .select({
      id: organizations.id,
      slug: organizations.slug,
      name: organizations.name,
      suspendedAt: organizations.suspendedAt,
      suspendedReason: organizations.suspendedReason,
      suspendedBy: organizations.suspendedBy,
    })
    .from(organizations)
    .where(eq(organizations.id, ctx.actor.orgId))
    .limit(1);
  if (!org) throw notFound("Organization");
  return org;
}

export const suspendOrg = defineAction({
  id: "platform.suspendOrg",
  description:
    "Suspend a merchant organization: the storefront stops serving, checkouts, downloads and " +
    "membership renewals halt, and every write except billing and revoking keys is refused with ACCOUNT_SUSPENDED. " +
    "Reads are untouched. Markii-only; the reason is recorded in the merchant's audit log.",
  input: z
    .object({
      /**
       * Recorded on the org row and in the audit log — **which the merchant's
       * owner and administrators can read** (`org.audit`). So it is not a
       * private note: write it as the thing you would say to them, because
       * you are. The standing payload does not repeat it (its message is
       * "contact support"), but the grounds belong in their audit trail — a
       * suspension a merchant cannot see the reason for in their own log is
       * not an audit trail. Required: a suspension with no reason is one
       * nobody can review later.
       */
      reason: z.string().trim().min(3).max(1000),
    })
    .strict(),
  permission: "platform.operate",
  riskTier: "high",
  requiresStepUp: true,
  undoable: true,
  inverse: () => ({
    actionId: "platform.unsuspendOrg",
    input: {},
    conflictCheck: "none" as const,
  }),
  async run(input, ctx) {
    const org = await targetOrg(ctx);
    if (org.suspendedAt) {
      throw conflict(
        `${org.slug} is already suspended (since ${org.suspendedAt.toISOString().slice(0, 10)}).`,
      );
    }

    const now = new Date();
    if (!ctx.dryRun) {
      await ctx.db
        .update(organizations)
        .set({
          suspendedAt: now,
          suspendedReason: input.reason,
          suspendedBy: ctx.actor.id,
          updatedAt: now,
        })
        .where(eq(organizations.id, org.id));
    }

    ctx.recordDiff({
      entity: "organization",
      entityId: org.id,
      path: "suspendedAt",
      before: null,
      after: now.toISOString(),
    });
    ctx.recordDiff({
      entity: "organization",
      entityId: org.id,
      path: "suspendedReason",
      before: null,
      after: input.reason,
    });

    return {
      orgId: org.id,
      slug: org.slug,
      suspendedAt: now.toISOString(),
      note: ctx.dryRun
        ? "Dry run: nothing was written."
        : "The storefront stops serving on the next request; nothing has to sweep.",
    };
  },
});

export const unsuspendOrg = defineAction({
  id: "platform.unsuspendOrg",
  description:
    "Lift a platform suspension. Standing returns to whatever billing says — a lapsed trial " +
    "or a dunning hold still applies on its own terms. Markii-only.",
  input: z.object({}).strict(),
  permission: "platform.operate",
  riskTier: "high",
  requiresStepUp: true,
  /**
   * Not undoable: the inverse would re-suspend with the *old* reason, and a
   * suspension is a fresh decision with its own reason every time.
   */
  undoable: false,
  async run(_input, ctx) {
    const org = await targetOrg(ctx);
    if (!org.suspendedAt) throw conflict(`${org.slug} is not suspended.`);

    if (!ctx.dryRun) {
      await ctx.db
        .update(organizations)
        .set({ suspendedAt: null, suspendedReason: null, suspendedBy: null, updatedAt: new Date() })
        .where(eq(organizations.id, org.id));
    }

    ctx.recordDiff({
      entity: "organization",
      entityId: org.id,
      path: "suspendedAt",
      before: org.suspendedAt.toISOString(),
      after: null,
    });
    ctx.recordDiff({
      entity: "organization",
      entityId: org.id,
      path: "suspendedReason",
      before: org.suspendedReason,
      after: null,
    });

    return {
      orgId: org.id,
      slug: org.slug,
      wasSuspendedSince: org.suspendedAt.toISOString(),
      note: ctx.dryRun
        ? "Dry run: nothing was written."
        : "Reinstated. Billing standing applies as before.",
    };
  },
});

export const resetMfa = defineAction({
  id: "platform.resetMfa",
  description:
    "Remove every authenticator from one staff member of this organization, void their unused " +
    "recovery codes and sign them out everywhere, so they re-enrol at their next sign-in. For a " +
    "merchant who has lost both their authenticator and their recovery codes. Markii-only; the " +
    "member is emailed, and the reset lands in the organization's audit log.",
  input: z
    .object({
      userId: z.string().uuid(),
      /**
       * How the operator confirmed this is really the account holder — the
       * whole risk of this action is someone talking support into it. Recorded
       * in the audit log, so "who reset it, and on what evidence" can be
       * answered later. Required and not trivially short.
       */
      verification: z.string().trim().min(10).max(1000),
    })
    .strict(),
  permission: "platform.operate",
  riskTier: "high",
  requiresStepUp: true,
  /** Nothing to restore: the old secret is gone at Supabase, by design. */
  undoable: false,
  async run(input, ctx) {
    const org = await targetOrg(ctx);

    const [member] = await ctx.db
      .select({ userId: staff.userId, email: staff.email, role: staff.role })
      .from(staff)
      .where(and(eq(staff.orgId, org.id), eq(staff.userId, input.userId)))
      .limit(1);
    // A 404 either way: this org has no such member, whatever else exists.
    if (!member?.userId) throw notFound("Staff member");

    /**
     * An operator may not reset their own factor. Doing so would let whoever
     * holds an operator's password — but not their phone — remove the one
     * thing standing between them and every merchant's store. A second
     * operator can do it for them.
     */
    if (member.userId === ctx.actor.id) {
      throw forbidden("An operator cannot reset their own two-factor authentication.");
    }

    const [{ n: factorCount }] = await sql<{ n: number }[]>`
      select count(*)::int as n from auth.mfa_factors where user_id = ${member.userId}::uuid
    `;
    /**
     * The notice goes to the **account's** email, not `staff.email`. The staff
     * row keeps the address the invitation went to, and a Secure Email Change
     * does not rewrite it — so a merchant who changed their address would be
     * told about a reset of their own account at one they may no longer read.
     */
    const [account] = await sql<{ email: string | null }[]>`
      select email from auth.users where id = ${member.userId}::uuid
    `;
    const notifyTo = account?.email ?? member.email;

    if (ctx.dryRun) {
      return {
        userId: member.userId,
        email: member.email,
        factorsToRemove: factorCount,
        note: "Dry run: nothing was removed and no one was signed out.",
      };
    }

    /**
     * The irreversible external call goes **first and in `run`**, never as a
     * post-commit effect — the same rule as a processor refund. An effect that
     * failed would leave an audit row saying the reset happened while the old
     * factor still worked.
     */
    const removal = await removeAllMfaFactors(member.userId);
    if (!removal.ok) {
      throw new ApiError(
        "INTERNAL",
        502,
        `Supabase refused to remove the authenticator (${removal.removed} of ${factorCount} removed). ` +
          "Nothing was reported as reset; try again.",
        { reason: removal.reason },
      );
    }

    // Void what the old enrolment issued. Used codes stay as history.
    await ctx.db
      .delete(mfaRecoveryCodes)
      .where(and(eq(mfaRecoveryCodes.userId, member.userId), isNull(mfaRecoveryCodes.usedAt)));
    const sessionsEnded = await revokeAllUserSessions(member.userId);

    ctx.recordDiff({
      entity: "user",
      entityId: member.userId,
      path: "mfaFactors",
      before: factorCount,
      after: 0,
    });
    /**
     * In the diff, not only the input, because the org's audit view shows the
     * diff: the merchant can read on what evidence support reset their account,
     * which is the answer they need if they never asked for it.
     */
    ctx.recordDiff({
      entity: "user",
      entityId: member.userId,
      path: "mfaResetVerification",
      before: null,
      after: input.verification,
    });

    const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
    const support = process.env.CONTACT_TO?.trim() || "support@markii.shop";
    ctx.effect(`email ${notifyTo} that their MFA was reset`, async () => {
      const mail = mfaReset({ orgName: org.name, signInUrl: `${base}/sign-in`, supportAddress: support });
      const sent = await sendPlatformMail({
        to: notifyTo,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        replyTo: support,
      });
      if (!sent.sent) console.error("[platform] MFA reset notice not sent", sent.reason);
    });

    return {
      userId: member.userId,
      email: member.email,
      factorsRemoved: removal.removed,
      sessionsEnded,
      /**
       * Where the notice is *queued* to. It sends after commit and a failure
       * is only logged, so this names the address — it does not claim delivery.
       */
      noticeTo: notifyTo,
      note: "They will be asked to set up a new authenticator at their next sign-in.",
    };
  },
});

// ---------------------------------------------------------------------------
// Theme marketplace review (D54)
// ---------------------------------------------------------------------------

/**
 * The listing an operator acts on — always the target org's own, so the audit
 * row lands in the designer's log as "Markii operator", like a suspension.
 */
async function targetListing(ctx: ActionContext, listingId: number) {
  if (ctx.actor.type !== "operator") throw forbidden("Only a platform operator may do this.");
  const [row] = await ctx.db
    .select()
    .from(themeListings)
    .where(and(eq(themeListings.id, listingId), eq(themeListings.orgId, ctx.actor.orgId ?? "")))
    .limit(1);
  if (!row) throw notFound("Listing");
  return row;
}

/**
 * Approve or reject the version waiting for review (owner, 2026-11-30: any
 * org may list, after review). Approving lists that version — buyers get it
 * from then on. Rejecting needs a note, which the designer reads; a listing
 * that already had an approved version goes on selling that one.
 */
export const reviewListing = defineAction({
  id: "platform.reviewListing",
  description:
    "Approve or reject the theme version waiting for review. A rejection needs a note for the " +
    "designer. Markii-only; recorded in the designer's audit log.",
  input: z
    .object({
      listingId: z.number().int().positive(),
      decision: z.enum(["approve", "reject"]),
      note: z.string().trim().max(1000).optional(),
    })
    .strict()
    .refine((v) => v.decision === "approve" || (v.note?.length ?? 0) >= 3, { message: "Say why it was rejected.", path: ["note"] }),
  permission: "platform.operate",
  riskTier: "medium",
  async run(input, ctx) {
    const row = await targetListing(ctx, input.listingId);
    if (row.status !== "pending") throw conflict("This listing has no version waiting for review.");
    const now = new Date();
    const approved = input.decision === "approve";
    const status = approved ? "listed" : row.listedVersion !== null ? "listed" : "rejected";
    await ctx.db
      .update(themeListings)
      .set({
        status,
        listedVersion: approved ? row.latestVersion : row.listedVersion,
        reviewNote: input.note ?? null,
        reviewedAt: now,
        reviewedBy: ctx.actor.id,
        updatedAt: now,
      })
      .where(eq(themeListings.id, row.id));
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "status", before: row.status, after: status });
    if (approved) ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "listedVersion", before: row.listedVersion, after: row.latestVersion });
    if (input.note) ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "reviewNote", before: row.reviewNote, after: input.note });
    return { listingId: row.id, status, listedVersion: approved ? row.latestVersion : row.listedVersion, version: row.latestVersion };
  },
});

/**
 * Take a listed theme down — a rights holder's take-down request for an image
 * in it (D53), or a theme that breaks the rules. Buyers can no longer install
 * it, including orgs that bought it: content someone has no right to ship
 * must stop shipping. Coming back takes a new submission and review.
 */
export const delistListing = defineAction({
  id: "platform.delistListing",
  description:
    "Take a marketplace theme down. Nobody can install it afterwards, buyers included. The reason " +
    "is shown to the designer. Markii-only.",
  input: z.object({ listingId: z.number().int().positive(), reason: z.string().trim().min(3).max(1000) }).strict(),
  permission: "platform.operate",
  riskTier: "high",
  requiresStepUp: true,
  async run(input, ctx) {
    const row = await targetListing(ctx, input.listingId);
    if (row.status === "delisted") throw conflict("This theme is already taken down.");
    const now = new Date();
    await ctx.db
      .update(themeListings)
      .set({ status: "delisted", reviewNote: input.reason, reviewedAt: now, reviewedBy: ctx.actor.id, updatedAt: now })
      .where(eq(themeListings.id, row.id));
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "status", before: row.status, after: "delisted" });
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "reviewNote", before: row.reviewNote, after: input.reason });
    return { listingId: row.id, status: "delisted" as const };
  },
});

/** Bounds that catch a slipped decimal, not a pricing policy. */
const enterpriseTermsSchema = z
  .object({
    monthlyPriceMinor: z.number().int().min(100).max(100_000_00),
    gmvThresholdMinor: z.number().int().min(0).max(1_000_000_000),
    overageRateBps: z
      .object({ physical: z.number().int().min(0).max(1000), digital: z.number().int().min(0).max(1000) })
      .strict(),
    storeLimit: z.number().int().min(1).max(1000),
    media: z
      .object({
        storageGb: z.number().int().min(1).max(100_000),
        monthlyEgressGb: z.number().int().min(1).max(1_000_000),
      })
      .strict(),
    abandonedCartMaxDays: z.number().int().min(MIN_CART_DAYS).max(MAX_CART_DAYS),
  })
  .strict();

/**
 * Records the Enterprise terms agreed with one merchant (D59) — price, threshold,
 * rates, stores, storage and how long abandoned carts may be kept — which is what makes the plan available to them.
 *
 * **It offers the plan; it does not put them on it.** The merchant confirms in
 * Billing and pays, and `planId` moves when Stripe says so, as for every plan:
 * an operator typing numbers here can never charge somebody's card.
 *
 * For a merchant already paying for Enterprise the limits apply at once and a new
 * price starts at their next renewal, on the subscription they have.
 */
export const setEnterpriseTerms = defineAction({
  id: "platform.setEnterpriseTerms",
  description:
    "Record the Enterprise terms agreed with this merchant, or withdraw them with null. The " +
    "merchant confirms and pays from Billing before the plan applies. Markii-only; the note is " +
    "recorded in the merchant's audit log.",
  input: z
    .object({
      terms: enterpriseTermsSchema.nullable(),
      /** Where the agreement is, for whoever asks later. The merchant can read it (`org.audit`). */
      note: z.string().trim().min(10).max(1000),
    })
    .strict(),
  permission: "platform.operate",
  riskTier: "high",
  requiresStepUp: true,
  /** An undo would move a real price back without anyone having agreed to it. */
  undoable: false,
  async run(input, ctx) {
    const { id: orgId } = await targetOrg(ctx);
    const [org] = await ctx.db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw notFound("Organization");
    const { terms } = input;
    const before = org.enterpriseTerms;

    if (!terms && org.planId === "enterprise") {
      throw conflict(
        `${org.slug} is on Enterprise. Their terms can be changed, but withdrawing them has to wait ` +
          "until they have moved to another plan.",
      );
    }

    /** A plan Markii gave is not paid for: a subscription still running out is for the plan before it (D178). */
    const paying =
      org.planGivenAt === null &&
      org.planId === "enterprise" &&
      org.stripeSubscriptionId !== null &&
      statusGrantsPlan(org.subscriptionStatus ?? "");
    const repriced = terms !== null && paying && terms.monthlyPriceMinor !== before?.monthlyPriceMinor;

    /**
     * Stripe first, as with a refund: if it refuses, nothing here has changed, and
     * the terms on screen are never a price the subscription does not carry.
     */
    if (repriced && !ctx.dryRun) {
      const price = await resolveEnterprisePrice(org.id, terms.monthlyPriceMinor);
      if (!price.ok) throw conflict(`Stripe refused the new price: ${price.message}`);
      const current = await retrieveSubscription(org.stripeSubscriptionId!);
      if (!current.ok) throw conflict(`Stripe could not read the subscription: ${current.message}`);
      if (!current.snapshot.itemId) throw conflict("The subscription has no line item to reprice.");
      const changed = await changeSubscriptionPrice({
        subscriptionId: org.stripeSubscriptionId!,
        itemId: current.snapshot.itemId,
        priceId: price.price.id,
        automaticTax: (await resolvePlatformTax(org.billingAddress)).application.applies,
        fromNextRenewal: true,
      });
      if (!changed.ok) throw conflict(`Stripe refused the new price: ${changed.message}`);
    }

    if (!ctx.dryRun) {
      await ctx.db
        .update(organizations)
        .set({ enterpriseTerms: terms, updatedAt: new Date() })
        .where(eq(organizations.id, org.id));
    }
    ctx.recordDiff({
      entity: "organization",
      entityId: org.id,
      path: "enterpriseTerms",
      before,
      after: terms,
    });

    return {
      orgId: org.id,
      slug: org.slug,
      terms,
      note: ctx.dryRun
        ? "Dry run: nothing was written."
        : !terms
          ? "Enterprise is no longer offered to this merchant."
          : repriced
            ? "Limits apply now. The new price starts at their next renewal."
            : paying
              ? "Limits apply now. The price is unchanged."
              : org.planGivenAt && org.planId === "enterprise"
                ? "Limits apply now. They are not charged for the plan."
                : "Enterprise now appears in their Billing page. It starts once they confirm and pay.",
    };
  },
});

/** Locked, so two operators at once cannot leave a plan one of them did not choose. */
async function lockedOrg(ctx: ActionContext, orgId: string): Promise<Organization> {
  const [org] = await ctx.db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1).for("update");
  if (!org) throw notFound("Organization");
  return org;
}

/**
 * Makes sure Stripe never charges this merchant for a plan again, and says when what they
 * already paid for runs out. A subscription whose payment is failing ends at once, since
 * Stripe would otherwise keep trying the card.
 */
async function stopPlanCharges(org: Organization, ctx: ActionContext): Promise<string | null> {
  if (!org.stripeSubscriptionId) return null;
  let endsAt = org.currentPeriodEnd?.toISOString() ?? null;
  if (!org.cancelAtPeriodEnd) endsAt = (await setCancellation.run({ cancelAtPeriodEnd: true }, ctx)).endsAt;
  if (ctx.dryRun) return endsAt;

  const now = await lockedOrg(ctx, org.id);
  if (!now.stripeSubscriptionId || !inDunningStatus(now.subscriptionStatus)) return endsAt;
  const ended = await cancelSubscriptionNow(now.stripeSubscriptionId);
  if (!ended.ok) throw conflict(`Stripe could not end the subscription, so nothing changed: ${ended.message}`);
  await mirrorCancellation(ctx.db, org.id, now.stripeSubscriptionId);
  return null;
}

/**
 * Puts an account on any plan at no charge, or stops doing so (D178). Any account, the
 * operator's own included.
 *
 * **Nothing is charged, and nothing goes on being charged**: a subscription they pay for
 * is stopped at Stripe before the plan is written, so a refusal there changes nothing here.
 * `planGivenAt` is what then keeps Stripe's later events from moving the plan.
 */
export const setPlan = defineAction({
  id: "platform.setPlan",
  description:
    "Put this account on any plan at no charge, or stop giving it one with null. Nothing is charged for the plan or for " +
    "sales while it is given, and a plan they were paying for is not renewed. Markii-only; recorded in the merchant's audit log.",
  input: z
    .object({
      planId: z.enum(PLAN_IDS).nullable(),
      /** Why, for whoever asks later. The merchant can read it (`org.audit`). */
      note: z.string().trim().max(1000).optional(),
    })
    .strict(),
  permission: "platform.operate",
  riskTier: "high",
  requiresStepUp: true,
  /** The subscription it stopped cannot be brought back by writing the old plan here. */
  undoable: false,
  async run(input, ctx) {
    const org = await lockedOrg(ctx, (await targetOrg(ctx)).id);
    if (org.closedAt) throw conflict("This account is closed. Its owner has to reopen it first.");
    if (input.planId === null && !org.planGivenAt) throw conflict("Markii is not giving this account a plan.");
    if (org.planGivenAt && input.planId === org.planId) throw conflict("This account already has that plan at no charge.");

    let paidPlanEndsAt: string | null = null;
    const givenAt = input.planId ? (org.planGivenAt ?? new Date()) : null;
    let planId = input.planId ?? FLOOR_PLAN;

    if (input.planId) {
      paidPlanEndsAt = await stopPlanCharges(org, ctx);
      if (!ctx.dryRun) {
        await ctx.db
          .update(organizations)
          .set({ planId, planGivenAt: givenAt, updatedAt: new Date() })
          .where(eq(organizations.id, org.id));
      }
    } else {
      /** Asked before anything is written. They are back on what they paid for, for as long as it still runs. */
      const paid =
        org.stripeSubscriptionId && statusGrantsPlan(org.subscriptionStatus ?? "")
          ? await retrieveSubscription(org.stripeSubscriptionId)
          : null;
      /** 404 is Stripe saying it is gone, which is an answer: they pay for nothing. */
      if (paid && !paid.ok && paid.status !== 404) throw conflict(`Stripe could not read their subscription, so nothing changed: ${paid.message}`);
      if (paid?.ok && statusGrantsPlan(paid.snapshot.status)) planId = paid.snapshot.planId ?? FLOOR_PLAN;
      if (!ctx.dryRun) {
        await ctx.db
          .update(organizations)
          .set({ planId, planGivenAt: null, updatedAt: new Date() })
          .where(eq(organizations.id, org.id));
        if (paid?.ok) await mirrorSubscription(ctx.db, org.id, paid.snapshot);
        else if (paid) await mirrorCancellation(ctx.db, org.id, org.stripeSubscriptionId!);
      }
    }

    ctx.recordDiff({ entity: "organization", entityId: org.id, path: "planId", before: org.planId, after: planId });
    ctx.recordDiff({
      entity: "organization",
      entityId: org.id,
      path: "planGivenAt",
      before: org.planGivenAt?.toISOString() ?? null,
      after: givenAt?.toISOString() ?? null,
    });

    if (!ctx.dryRun) {
      ctx.effect("match the memberships shoppers pay for to whether the stores are open", async () => {
        const sync = await syncMembershipCollection(org.id);
        // Any missed here is put right when Stripe next bills it (`invoice.created`).
        if (sync.failed) console.error(`[platform.setPlan] ${org.id}: ${sync.failed} memberships not matched: ${sync.problems[0]}`);
      });
    }

    const after = ctx.dryRun ? { ...org, planId, planGivenAt: givenAt } : await lockedOrg(ctx, org.id);
    return {
      orgId: org.id,
      slug: org.slug,
      planId,
      given: givenAt !== null,
      /** When a plan they had paid for ends. It is not renewed. */
      paidPlanEndsAt,
      storesOffline: storefrontHeld(accountStanding(after)),
    };
  },
});
