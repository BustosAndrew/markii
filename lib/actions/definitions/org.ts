import { eq } from "drizzle-orm";
import { z } from "zod";
import { ApiError, notFound } from "../../api";
import { serializeOrg } from "../../auth/serialize";
import { billingConfigured, syncCustomerBillingDetails } from "../../billing/stripe-billing";
import { organizations } from "../../db";
import { beforeByPath } from "../inverse";
import { defineAction } from "../registry";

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
    "Only the fields supplied change. The plan is not here; that is billing.changePlan.",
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
