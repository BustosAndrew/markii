import type { EnterpriseTerms, Organization, PublicPlanId } from "./db";
import { tokensByModel, type AgentModelKey } from "./ops-agents/config";

/**
 * Plan → entitlements. The numbers come from `docs/PRICING.md` §3 (**D39**,
 * owner 2026-08-06, superseding D1) and this file is their **only**
 * representation in code.
 *
 * Physical and digital carry different rates above **one** yearly threshold
 * (D120) — see `overageRateBps` below and `lib/commerce/product-class.ts` for how a sale
 * is attributed to one.
 *
 * Entitlements are derived rather than stored on the org row on purpose: a
 * denormalized copy drifts the moment pricing changes, and then two gates
 * disagree about what a merchant bought. `docs/PRICING.md` calls for "a single
 * typed `entitlements` object [driving] every gate" — this is it.
 */

export type Entitlements = {
  storeLimit: number;
  /** `null` = unlimited. Every plan has unlimited seats (D1) — this kills the per-seat add-on. */
  staffSeatLimit: number | null;
  /**
   * Annual threshold in **billing-currency minor units**, not dollars. USD has
   * two decimals, so $150k is 15_000_000 — but the exponent is the currency's,
   * never a hardcoded 100 (D31).
   */
  gmvThresholdMinor: number;
  /**
   * Basis points on the slice **above** the threshold only. 150 = 1.50%.
   *
   * **The threshold is one for everything sold**, counted from January 1 (D120): a
   * merchant with $40k physical and $40k digital on Growth is $30k over the $50k
   * line. The part over it is split between the two by how much of each was sold.
   *
   * The rates differ because the competition differs (`docs/COMPETITORS.md`):
   * Squarespace charges 0% on physical goods from $29/mo, so there is no room
   * there — but it taxes digital and memberships at 5% on the same plan, which
   * is the gap the digital rate is priced into.
   */
  overageRateBps: { physical: number; digital: number };
  addOns: { agentOps: boolean; chargebackAssist: boolean };
  media: { storageGb: number; monthlyEgressGb: number };
  /** The longest a merchant may keep a cart nobody bought, in days after it stops working (D80). */
  abandonedCartMaxDays: number;
  /** AI use for the whole team each UTC month, in Sonnet tokens (D119). `tokensByModel` gives the other models'. */
  aiSonnetTokensPerMonth: number;
};

type PlanSpec = Omit<Entitlements, "addOns"> & {
  /** Add-ons this plan includes outright, before anything the org has purchased. */
  includedAddOns: Partial<Entitlements["addOns"]>;
  /**
   * Prices in USD minor units (`docs/PRICING.md` §3, signed off 2026-08-10).
   *
   * `annualPerMonthMinor` is the per-month figure when billed yearly, which is
   * how the table states it — not the yearly total. Annual is materially
   * cheaper for Markii too, not just a discount: Stripe's 30¢ fixed fee makes a
   * $19 monthly charge cost ~4.5% of revenue against ~3.8% annually (D2).
   */
  monthlyPriceMinor: number;
  annualPerMonthMinor: number;
};

const PLANS: Record<PublicPlanId, PlanSpec> = {
  starter: {
    storeLimit: 1,
    staffSeatLimit: null,
    gmvThresholdMinor: 1_000_00,
    overageRateBps: { physical: 150, digital: 300 },
    media: { storageGb: 10, monthlyEgressGb: 50 },
    abandonedCartMaxDays: 90,
    aiSonnetTokensPerMonth: 1_000_000,
    monthlyPriceMinor: 19_00,
    annualPerMonthMinor: 15_00,
    includedAddOns: {},
  },
  growth: {
    storeLimit: 3,
    staffSeatLimit: null,
    gmvThresholdMinor: 50_000_00,
    overageRateBps: { physical: 50, digital: 150 },
    media: { storageGb: 50, monthlyEgressGb: 250 },
    abandonedCartMaxDays: 180,
    aiSonnetTokensPerMonth: 3_000_000,
    monthlyPriceMinor: 49_00,
    annualPerMonthMinor: 39_00,
    includedAddOns: {},
  },
  scale: {
    storeLimit: 10,
    staffSeatLimit: null,
    gmvThresholdMinor: 100_000_00,
    overageRateBps: { physical: 25, digital: 50 },
    media: { storageGb: 250, monthlyEgressGb: 1024 },
    abandonedCartMaxDays: 365,
    aiSonnetTokensPerMonth: 10_000_000,
    monthlyPriceMinor: 129_00,
    annualPerMonthMinor: 99_00,
    // Chargeback Assist is "included" at Scale, "available" below (PRICING §3).
    includedAddOns: { chargebackAssist: true },
  },
};

export type PlanCatalogEntry = {
  planId: PublicPlanId;
  monthlyPriceMinor: number;
  annualPerMonthMinor: number;
  gmvThresholdMinor: number;
  overageRateBps: { physical: number; digital: number };
  storeLimit: number;
  staffSeatLimit: number | null;
  media: Entitlements["media"];
  abandonedCartMaxDays: number;
  /** The month's AI allowance as each model's tokens (D119): one allowance, not three. */
  aiTokensPerMonth: Record<AgentModelKey, number>;
  includedAddOns: Partial<Entitlements["addOns"]>;
};

/**
 * The public plan catalog (§17 `GET /api/billing/plans`). Enterprise is not in
 * it: its terms are agreed per merchant (D59), so there is no price to publish.
 *
 * Prices were signed off on **2026-08-10** (D39) and surface as `status:
 * "final"`. Add-on prices are a separate question and remain proposed — Agent
 * Ops and Chargeback Assist do not exist, and their pricing was never part of
 * that decision.
 *
 * This file stays the **only** source of the numbers. A Stripe Price that
 * disagrees with it is refused rather than charged (`resolvePrice`), and
 * `pnpm stripe:prices` provisions from here so the two cannot drift.
 */
export function planCatalog(): PlanCatalogEntry[] {
  return (Object.keys(PLANS) as PublicPlanId[]).map((planId) => {
    const p = PLANS[planId];
    return {
      planId,
      monthlyPriceMinor: p.monthlyPriceMinor,
      annualPerMonthMinor: p.annualPerMonthMinor,
      gmvThresholdMinor: p.gmvThresholdMinor,
      overageRateBps: p.overageRateBps,
      storeLimit: p.storeLimit,
      staffSeatLimit: p.staffSeatLimit,
      media: p.media,
      abandonedCartMaxDays: p.abandonedCartMaxDays,
      aiTokensPerMonth: tokensByModel(p.aiSonnetTokensPerMonth),
      includedAddOns: p.includedAddOns,
    };
  });
}

export function planPricing(planId: PublicPlanId): { monthlyPriceMinor: number; annualPerMonthMinor: number } {
  const p = PLANS[planId];
  return { monthlyPriceMinor: p.monthlyPriceMinor, annualPerMonthMinor: p.annualPerMonthMinor };
}

/** The agreed limit on keeping abandoned carts, or Scale's for terms recorded before there was one. */
export function enterpriseCartMaxDays(terms: Pick<EnterpriseTerms, "abandonedCartMaxDays">): number {
  return terms.abandonedCartMaxDays ?? PLANS.scale.abandonedCartMaxDays;
}

/** Enterprise includes Scale's AI use: the agreed terms do not name an amount. */
export const ENTERPRISE_AI_SONNET_TOKENS = PLANS.scale.aiSonnetTokensPerMonth;

/** An Enterprise merchant's own terms as a plan (D59). Billed monthly only. */
function enterpriseSpec(terms: EnterpriseTerms): PlanSpec {
  return {
    ...terms,
    abandonedCartMaxDays: enterpriseCartMaxDays(terms),
    aiSonnetTokensPerMonth: ENTERPRISE_AI_SONNET_TOKENS,
    staffSeatLimit: null,
    annualPerMonthMinor: terms.monthlyPriceMinor,
    includedAddOns: PLANS.scale.includedAddOns,
  };
}

/**
 * The plan an org is on, whichever kind. Enterprise with no terms should not
 * exist — withdrawing them from a merchant on the plan is refused — so it reads as
 * Scale, the most any published plan grants, rather than taking a store down.
 */
function planOf(org: Pick<Organization, "planId" | "enterpriseTerms">): PlanSpec {
  if (org.planId !== "enterprise") return PLANS[org.planId];
  return org.enterpriseTerms ? enterpriseSpec(org.enterpriseTerms) : PLANS.scale;
}

/** What this org's plan costs — its own agreed price on Enterprise. */
export function pricingFor(
  org: Pick<Organization, "planId" | "enterpriseTerms">,
): { monthlyPriceMinor: number; annualPerMonthMinor: number } {
  const { monthlyPriceMinor, annualPerMonthMinor } = planOf(org);
  return { monthlyPriceMinor, annualPerMonthMinor };
}

/**
 * Resolve what an org may actually do: plan baseline, plus purchased add-ons and
 * extra storefronts.
 */
export function entitlementsFor(
  org: Pick<
    Organization,
    "planId" | "enterpriseTerms" | "addOnAgentOps" | "addOnChargebackAssist" | "extraStorefronts"
  >,
): Entitlements {
  const plan = planOf(org);
  return {
    storeLimit: plan.storeLimit + org.extraStorefronts,
    staffSeatLimit: plan.staffSeatLimit,
    gmvThresholdMinor: plan.gmvThresholdMinor,
    overageRateBps: plan.overageRateBps,
    media: plan.media,
    abandonedCartMaxDays: plan.abandonedCartMaxDays,
    aiSonnetTokensPerMonth: plan.aiSonnetTokensPerMonth,
    addOns: {
      agentOps: plan.includedAddOns.agentOps ?? org.addOnAgentOps,
      chargebackAssist: plan.includedAddOns.chargebackAssist ?? org.addOnChargebackAssist,
    },
  };
}
