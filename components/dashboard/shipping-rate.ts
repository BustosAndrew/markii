import { decimalMinor, formatMinor, parseDecimalToMinor } from "@markii/renderer/money";
import { amountHelp } from "@/lib/amount-help";
import type { ShippingRate } from "@/lib/api/tax-shipping";

/** The shipping form's arithmetic, kept out of the component so it can be tested alone. */

export type RateDraft = {
  name: string;
  type: ShippingRate["type"];
  price: string;
  minWeight: string;
  maxWeight: string;
  minSubtotal: string;
  maxSubtotal: string;
  enabled: boolean;
};

const BOUNDS = ["minWeightGrams", "maxWeightGrams", "minSubtotalMinor", "maxSubtotalMinor"] as const;
type Bound = (typeof BOUNDS)[number];

/** The limits each type is made of. The form shows these and only these. */
const TYPE_BOUNDS: Record<ShippingRate["type"], readonly Bound[]> = {
  flat: [],
  weight_based: ["minWeightGrams", "maxWeightGrams"],
  price_based: ["minSubtotalMinor", "maxSubtotalMinor"],
  free_over_threshold: ["minSubtotalMinor"],
};

export type RateInput = Pick<ShippingRate, "name" | "type" | "currency" | "priceMinor" | "enabled"> &
  Partial<Record<Bound, number | null>>;

export function draftOf(rate: ShippingRate | null): RateDraft {
  const money = (minor?: number | null) => (rate == null || minor == null ? "" : decimalMinor(minor, rate.currency));
  return {
    name: rate?.name ?? "",
    type: rate?.type ?? "flat",
    price: rate && rate.type !== "free_over_threshold" ? money(rate.priceMinor) : "",
    minWeight: rate?.minWeightGrams?.toString() ?? "",
    maxWeight: rate?.maxWeightGrams?.toString() ?? "",
    minSubtotal: money(rate?.minSubtotalMinor),
    maxSubtotal: money(rate?.maxSubtotalMinor),
    enabled: rate?.enabled ?? true,
  };
}

/** What the server would refuse, said in the form's words rather than its field names. */
export function readDraft(
  draft: RateDraft,
  currency: string,
): { ok: true; rate: RateInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const name = draft.name.trim();
  if (!name) return fail("Give the rate a name. Shoppers see it at checkout.");

  const free = draft.type === "free_over_threshold";
  const priceMinor = free ? 0 : parseDecimalToMinor(draft.price, currency);
  if (priceMinor === null) {
    return fail(`Enter a valid price. ${amountHelp(currency)}`);
  }

  const rate: RateInput = { name, type: draft.type, currency, priceMinor, enabled: draft.enabled };
  const typed: Record<Bound, string> = {
    minWeightGrams: draft.minWeight,
    maxWeightGrams: draft.maxWeight,
    minSubtotalMinor: draft.minSubtotal,
    maxSubtotalMinor: draft.maxSubtotal,
  };
  for (const bound of TYPE_BOUNDS[draft.type]) {
    const text = typed[bound].trim();
    if (!text) {
      rate[bound] = null;
      continue;
    }
    const weight = bound.endsWith("Grams");
    const value = weight
      ? /^\d{1,9}$/.test(text)
        ? Number(text)
        : null
      : parseDecimalToMinor(text, currency);
    if (value === null) {
      return fail(
        weight ? "Enter weights in whole grams, like 1000." : `Enter valid order totals. ${amountHelp(currency)}`,
      );
    }
    rate[bound] = value;
  }

  if (free && rate.minSubtotalMinor == null) {
    return fail("Enter the order total that makes shipping free.");
  }
  if (draft.type === "weight_based" && rate.minWeightGrams == null && rate.maxWeightGrams == null) {
    return fail("Enter at least one weight limit.");
  }
  if (draft.type === "price_based" && rate.minSubtotalMinor == null && rate.maxSubtotalMinor == null) {
    return fail("Enter at least one order total limit.");
  }
  const crossed = (min?: number | null, max?: number | null) =>
    min != null && max != null && min > max;
  if (
    crossed(rate.minWeightGrams, rate.maxWeightGrams) ||
    crossed(rate.minSubtotalMinor, rate.maxSubtotalMinor)
  ) {
    return fail("The lower limit is above the upper one, so this rate would never apply.");
  }
  return { ok: true, rate };
}

/**
 * Only what changed, so the audit log names the real edit.
 *
 * Limits count for **every** type at checkout, not only the type they belong to.
 * So changing type clears the old type's limits, which the form no longer shows;
 * and limits set on a rate through the API are left alone by an unrelated edit.
 */
export function ratePatch(before: ShippingRate, after: RateInput): Partial<RateInput> {
  const next: RateInput = { ...after };
  if (before.type !== after.type) {
    for (const bound of BOUNDS) if (!TYPE_BOUNDS[after.type].includes(bound)) next[bound] = null;
  }
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => value !== (before[key as keyof ShippingRate] ?? null),
    ),
  );
}

function range(min: string | null, max: string | null): string | null {
  if (min && max) return `${min} to ${max}`;
  if (min) return `${min} and over`;
  return max ? `up to ${max}` : null;
}

/** Price and every limit in force. A limit left out would hide why a rate is not offered. */
export function rateSummary(rate: ShippingRate, severalCurrencies = false): string {
  const { currency } = rate;
  const money = (minor?: number | null) => (minor == null ? null : formatMinor(minor, currency));
  const grams = (g?: number | null) => (g == null ? null : `${g.toLocaleString("en-US")} g`);
  const weight = range(grams(rate.minWeightGrams), grams(rate.maxWeightGrams));
  const total = range(money(rate.minSubtotalMinor), money(rate.maxSubtotalMinor));
  const price = rate.type === "free_over_threshold" ? 0 : rate.priceMinor;
  return [price === 0 ? (severalCurrencies ? `Free (${currency})` : "Free") : formatMinor(price, currency), weight, total && `orders ${total}`]
    .filter(Boolean)
    .join(" · ");
}
