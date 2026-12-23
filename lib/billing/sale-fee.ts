import type { DbHandle, FeeCollection, PlanId, SaleFee } from "../db";
import { organizations } from "../db";
import { eq } from "drizzle-orm";
import { ownOrAllocated } from "../commerce/allocation";
import { netSalesByClass, type ClassifiableLine, type ProductClass } from "../commerce/product-class";
import { entitlementsFor, type Entitlements } from "../plans";
import { computeThresholdFee } from "./fees";
import { computeT12 } from "./rollup";

/**
 * Markii's fee on one sale (D59) — taken out of the payment as it happens rather
 * than added to a bill afterwards.
 *
 * The merchant pays it, never the shopper: the price charged does not move, and
 * Stripe sends Markii its share of the charge while the rest settles to the
 * merchant's own account. It is the same marginal arithmetic as the monthly fee
 * (`fees.ts`) run on a "period" of one sale, so the sale that crosses the
 * threshold pays only on the part above it.
 */

const CLASSES = ["physical", "digital"] as const;

/**
 * Whether this merchant's fee comes out of each sale. Monthly billing is an
 * Enterprise option, so a merchant who leaves Enterprise is back to per-sale
 * without anything having to reset their stored choice.
 */
export function collectsPerSale(org: { planId: PlanId; feeCollection: FeeCollection }): boolean {
  return !(org.planId === "enterprise" && org.feeCollection === "invoice");
}

/** The fee for one sale, given what each class had sold in the 12 months before it. */
export function feeForSale(input: {
  t12BeforeMinor: Record<ProductClass, number>;
  saleMinor: Record<ProductClass, number>;
  entitlements: Pick<Entitlements, "gmvThresholdMinor" | "overageRateBps">;
}): SaleFee {
  const one = (cls: ProductClass) => {
    const saleMinor = Math.max(0, input.saleMinor[cls]);
    const thresholdMinor = input.entitlements.gmvThresholdMinor;
    const overageRateBps = input.entitlements.overageRateBps[cls];
    const { feeMinor, billableMinor } = computeThresholdFee({
      t12NetSalesMinor: input.t12BeforeMinor[cls] + saleMinor,
      periodNetSalesMinor: saleMinor,
      thresholdMinor,
      overageRateBps,
    });
    return { feeMinor, billableMinor, thresholdMinor, overageRateBps };
  };
  return { physical: one("physical"), digital: one("digital") };
}

export function totalFee(fee: SaleFee | null): number {
  return fee ? fee.physical.feeMinor + fee.digital.feeMinor : 0;
}

/** The same sale with nothing taken — a fee Stripe would not carry, or one never due. */
export function withoutFee(fee: SaleFee): SaleFee {
  return {
    physical: { ...fee.physical, feeMinor: 0 },
    digital: { ...fee.digital, feeMinor: 0 },
  };
}

/**
 * The fee to send with a payment, or **null when this merchant is billed monthly**.
 *
 * Zero, not null, whenever a per-sale merchant owes nothing: below the threshold,
 * on a store that is not live (test sales never count, `docs/PRICING.md` §4.1),
 * or in a currency other than the one the threshold is in — there is no exchange
 * rate to measure that sale with, and guessing one would take the wrong amount
 * out of a real payment.
 *
 * Sums the ledger live rather than reading the nightly rollup, which can be a day
 * old: a day of sales is exactly what decides whether this one crosses the line.
 * Two checkouts open at once each see the sales before both, so the fee can come
 * out slightly low, never high.
 */
export async function saleFeeFor(
  handle: DbHandle,
  input: {
    orgId: string;
    currency: string;
    saleMinor: Record<ProductClass, number>;
    /** False for a store that is not live, or a payment made in Stripe's test mode by a live one. */
    production: boolean;
    now?: Date;
  },
): Promise<SaleFee | null> {
  const [org] = await handle
    .select()
    .from(organizations)
    .where(eq(organizations.id, input.orgId))
    .limit(1);
  if (!org) throw new Error(`Organization ${input.orgId} not found`);
  if (!collectsPerSale(org)) return null;

  const t12BeforeMinor: Record<ProductClass, number> = { physical: 0, digital: 0 };
  for (const row of await computeT12(org.id, input.now ?? new Date(), handle)) {
    if (row.productClass) t12BeforeMinor[row.productClass] = row.netSalesMinor;
  }
  const fee = feeForSale({
    t12BeforeMinor,
    saleMinor: input.saleMinor,
    entitlements: entitlementsFor(org),
  });
  return input.production && org.currency.toUpperCase() === input.currency.toUpperCase()
    ? fee
    : withoutFee(fee);
}

/**
 * A basket's net sales per class, split the way completion will meter it: each
 * line's discount is found the way `order_lines` finds it, so the fee is worked
 * out on the figures the ledger will hold.
 */
export async function splitSale(
  handle: DbHandle,
  lines: (Omit<ClassifiableLine, "discountMinor"> & { discountMinor?: number })[],
  discountMinor: number,
): Promise<Record<ProductClass, number>> {
  const discounts = ownOrAllocated(
    discountMinor,
    lines.map((l) => l.discountMinor),
    lines.map((l) => l.subtotalMinor),
  );
  return netSalesByClass(
    handle,
    lines.map((l, i) => ({ ...l, discountMinor: discounts[i] })),
  );
}

/**
 * The fee as a percentage for a Stripe subscription's first invoice, which is
 * finalised the moment it is created and so accepts no exact amount. Two decimals
 * is Stripe's limit; rounded **down**, so the rounding is never the merchant's.
 */
export function feePercent(feeMinor: number, totalMinor: number): number {
  if (feeMinor <= 0 || totalMinor <= 0) return 0;
  return Math.floor((feeMinor * 10_000) / totalMinor) / 100;
}

/** The order timeline's explanation of a fee, or null when none was taken. */
export function describeSaleFee(fee: SaleFee, format: (minor: number) => string): string | null {
  const parts = CLASSES.filter((cls) => fee[cls].feeMinor > 0).map((cls) => {
    const f = fee[cls];
    return (
      `${(f.overageRateBps / 100).toFixed(2)}% of the ${format(f.billableMinor)} above your ` +
      `${format(f.thresholdMinor)} threshold for ${cls} goods`
    );
  });
  return parts.length
    ? `Markii's sales fee on this order was ${format(totalFee(fee))}: ${parts.join(", plus ")}. ` +
        "It came out of your payout, not the shopper's price."
    : null;
}
