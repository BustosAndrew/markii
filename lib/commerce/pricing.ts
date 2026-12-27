import { and, eq, gt, inArray, or, sql } from "drizzle-orm";
import {
  checkoutSessions,
  inventoryReservations,
  cartLines,
  db,
  inventoryLedger,
  products,
  variants,
  type Cart,
  type CheckoutLineSnapshot,
  type Product,
  type Variant,
} from "../db";
import type { ShopperWording } from "../i18n/errors";
import { addOnCatalog, addOnName, addOnTaxCode, choiceProductId, inStock, optionsToChoose, pickAddOn, renews, type AddOnOptionJson } from "./add-ons";
import { evaluateDiscounts, type DiscountEvaluation } from "./discounts";
import { expiredHolds, unitsInOpenCheckouts } from "./held-stock";
import { selectedRate, type QuotedRate, type ShippingQuote } from "./shipping";
import { calculateTax } from "./tax";
import { chargeStep, roundToCharge } from "@markii/renderer/money";
import { nothingTaxable, stripeTaxCode, taxableParts, taxByLine } from "./tax-lines";
import { offered } from "./offered";

/**
 * Server-side cart pricing (§18.4).
 *
 * **This module is the only place a cart total is produced.** `docs/BACKEND.md`
 * §4 makes it non-negotiable: prices, discounts, tax, and totals are recomputed
 * server-side and a client-supplied amount is never trusted. Nothing here reads
 * a request body — every input comes from the catalog.
 *
 * The second rule it enforces is the no-fabrication one. Discounts (§18.5) and
 * tax and shipping (§18.6) are not built. A zero in those fields would read as
 * "no tax is due", which is a claim this code cannot make, so each carries an
 * explicit {@link ComponentState} and the caller must surface it. A total that
 * omits an uncalculated component is `provisional`, never `final`.
 */

/** Why a money component is what it is. Callers must render this, not just the number. */
export type ComponentState =
  /** Calculated from real configuration. */
  | "calculated"
  /** Genuinely zero — nothing to charge. */
  | "none"
  /** The engine that would produce this has not been built or configured yet. */
  | "not_configured";

export type MoneyComponent = {
  amountMinor: number;
  state: ComponentState;
  note?: string;
  /**
   * `note` as a sentence id and its values — how `cartResponse` words it in the
   * shopper's language (D55). Never on the wire: `note` is what callers read.
   */
  noteWording?: ShopperWording;
};

/**
 * Tax, plus the jurisdictions it came from.
 *
 * **The breakdown was being computed and thrown away.** Both engines produce one
 * — a manual rate has a name and a rate, and Stripe Tax returns a row per
 * jurisdiction — and `priceCart` was flattening the result into a bare
 * `MoneyComponent`, so nothing downstream could show a shopper *what* they were
 * charged. That is not a cosmetic loss: several jurisdictions require the
 * itemisation on a receipt, and a single "Tax $4.99" line on a Colorado order
 * hides a state rate, a city rate, and a district rate that a merchant has to be
 * able to account for separately.
 *
 * Typed apart from `MoneyComponent` rather than widening it, because a discount
 * and a shipping charge have no jurisdictions and a field that is always absent
 * on two of three components is a field callers stop trusting.
 */
export type TaxComponent = MoneyComponent & {
  /** Empty when nothing was calculated — never absent, so callers can map it. */
  breakdown: { name: string; rateBps: number; amountMinor: number }[];
};

/** Something the shopper has to be told about a line before they pay. */
export type LineIssue =
  | { code: "price_changed"; wasMinor: number; nowMinor: number }
  /**
   * `reason` is English and stays for API callers; `cause` is what a storefront
   * words from its own labels in the shopper's language (D55).
   */
  | { code: "unavailable"; reason: string; cause: "removed" | "not_for_sale" | "option_gone" | "option_needed" | "currency_changed" }
  /** An add-on on it is priced in another currency, so the two cannot be one payment (D128). */
  | { code: "unavailable"; reason: string; cause: "add_on_currency"; addOnId: number }
  /** `addOnId`: the line itself is in stock and this add-on on it is not. */
  | { code: "insufficient_stock"; available: number; requested: number; addOnId?: number }
  /** An add-on that comes in several options, with none chosen. Its options are on the line. */
  | { code: "add_on_option"; addOnId: number };

export type PricedLine = {
  id: number;
  productId: number;
  variantId: number | null;
  title: string;
  /** Kept apart from `title` so the order snapshot can show them separately (§18.7). */
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  /** `variants`: the options to pick between, when there are several. `variantId` is the one picked. */
  addOns: {
    productId: number;
    variantId: number | null;
    name: string;
    unitPriceMinor: number;
    mandatory: boolean;
    variants?: AddOnOptionJson[];
  }[];
  /**
   * The optional add-ons this line could carry, chosen or not, in the
   * merchant's order — what the cart offers as a checkbox per line (a chosen
   * one is also in `addOns`). The same rule as the product page (`addOnsFor`):
   * enabled, this store's, in stock, never members-only — except that a chosen
   * one which has since sold out stays, so it can be unticked. Display only; nothing is charged
   * from it.
   */
  optionalAddOns: { productId: number; name: string; unitPriceMinor: number; variants?: AddOnOptionJson[] }[];
  /** `(unit + add-ons) × quantity`. */
  lineTotalMinor: number;
  currency: string;
  /** It, or an add-on on it, gives a one-time membership. A renewing one is sold by the subscription checkout. */
  grantsMembership: boolean;
  issues: LineIssue[];
};

export type PricedCart = {
  currency: string;
  lines: PricedLine[];
  subtotalMinor: number;
  discount: MoneyComponent;
  tax: TaxComponent;
  shipping: MoneyComponent;
  /** Rates the shopper may pick from, so the cart and the rate list never disagree. */
  shippingRates: QuotedRate[];
  shippingState: ShippingQuote["state"];
  /** The name of the rate chosen, for the order. Null when none applies. */
  shippingMethod: string | null;
  /** What applied and, crucially, what did not and why (§18.5). */
  discounts: DiscountEvaluation["applied"];
  rejectedCodes: DiscountEvaluation["rejected"];
  totalMinor: number;
  /**
   * `final` only when every component is `calculated` or `none`. A provisional
   * total must never be presented to a shopper as the amount they will pay.
   */
  totalState: "final" | "provisional";
  /**
   * Stripe's `taxcalc_…` when Stripe Tax produced `tax`, else null (§18.6).
   *
   * Frozen onto the checkout session, and from there turned into the merchant's
   * Stripe Tax transaction once the payment succeeds. It travels with the quote
   * because the cart's own cached calculation moves the moment the shopper edits
   * their basket, and a transaction created from the wrong one files tax against
   * an order that was never placed.
   */
  taxCalculationId: string | null;
  /** Everything in it is marked not taxable, so no tax will ever be due on it. */
  nothingTaxable: boolean;
  /** Each line's own discount and tax, in `lines` order. Sums to `discount` and `tax`. For the order, not shown. */
  lineMoney: Pick<CheckoutLineSnapshot, "discountMinor" | "taxMinor" | "taxReferences">[];
  /** For a membership that renews: what each later payment is, before any tax added to it. Null otherwise. */
  renewal: { interval: "month" | "year"; amountMinor: number } | null;
  /** What Stripe Tax is told each line is, in `lines` order. Null: the store's default. */
  lineTaxCodes: (string | null)[];
  /** Blocking problems — a cart with any of these cannot open a checkout. */
  issues: LineIssue[];
};

/**
 * Available-to-sell for a variant: on hand, minus what in-flight checkouts hold.
 *
 * Read-only and unlocked — fine for displaying a cart, **not** for deciding
 * whether a sale may proceed. That decision reads under a row lock inside a
 * transaction; see `lib/commerce/reservations.ts`.
 */
export async function availableToSell(variantId: number, forCartId?: number): Promise<number> {
  const [row] = await db
    .select({
      available: sql<string>`coalesce(sum(${inventoryLedger.availableDelta}), 0)`,
      committed: sql<string>`coalesce(sum(${inventoryLedger.committedDelta}), 0)`,
      expired: expiredHolds(variantId),
    })
    .from(inventoryLedger)
    .where(eq(inventoryLedger.variantId, variantId));
  const free = Number(row?.available ?? 0) - Number(row?.committed ?? 0) + Number(row?.expired ?? 0);
  if (forCartId === undefined) return free;

  /**
   * What this cart's own open checkout holds is available **to this cart**.
   * Counted against it, a shopper going back to change a basket with the last
   * unit in it was told there were none left.
   */
  const [own] = await db
    .select({ held: sql<string>`coalesce(sum(${inventoryReservations.quantity}), 0)` })
    .from(inventoryReservations)
    .innerJoin(checkoutSessions, eq(checkoutSessions.id, inventoryReservations.checkoutSessionId))
    .where(
      and(
        eq(checkoutSessions.cartId, forCartId),
        eq(inventoryReservations.variantId, variantId),
        eq(inventoryReservations.status, "held"),
        // An expired one is free to everybody, so it is counted already.
        gt(inventoryReservations.expiresAt, sql`now()`),
      ),
    );
  return free + Number(own?.held ?? 0);
}

/**
 * What one unit of a line costs right now.
 *
 * Variant price wins when there is a variant; otherwise the product's own price.
 * That fallback exists in exactly one function so it cannot drift between the
 * cart, the checkout quote, and the order — three places that disagreeing about
 * price is how a shopper gets charged something they were never shown.
 */
export function unitPriceOf(product: Product, variant: Variant | null): number {
  return variant ? variant.priceMinor : product.priceCents;
}

/**
 * Prices a cart from the current catalog.
 *
 * Stock is checked but **not reserved** — reservation happens at payment
 * authorization (`lib/commerce/reservations.ts`), not while browsing. Holding
 * stock for every open cart would let anyone empty a store without paying.
 */
export async function priceCart(cart: Cart): Promise<PricedCart> {
  const rows = await db.select().from(cartLines).where(eq(cartLines.cartId, cart.id));

  const productIds = new Set<number>();
  for (const l of rows) {
    productIds.add(l.productId);
    for (const c of l.addOnIds) productIds.add(choiceProductId(c));
  }
  const prods = productIds.size
    ? await db.select().from(products).where(inArray(products.id, [...productIds]))
    : [];
  /**
   * Required add-ons ride on every line whether or not they were chosen, so
   * they are loaded too. Only the chosen ones used to be — and nothing sends a
   * choice (the storefront's button has none), so a required add-on was looked
   * up, not found, and dropped: no cart ever charged one, while the product
   * page, its JSON-LD and the agent checkout all said it was required. Read
   * from this store only, as `addOnsFor` reads them.
   *
   * Optional ones are loaded too, chosen or not, so a line can offer them
   * (`optionalAddOns`) — that is how a shopper changes a line's add-ons
   * without removing it and starting again.
   */
  const listedIds = [
    ...new Set(prods.flatMap((p) => p.addOns.map((a) => a.productId))),
  ].filter((id) => !productIds.has(id));
  if (listedIds.length) {
    prods.push(
      ...(await db
        .select()
        .from(products)
        .where(and(inArray(products.id, listedIds), eq(products.siteId, cart.siteId)))),
    );
  }
  const variantIds = rows.map((l) => l.variantId).filter((v): v is number => v != null);
  // A line with no option picked needs its product's options, in case it has gained some since.
  const unpicked = rows.filter((l) => l.variantId == null).map((l) => l.productId);
  const vars = rows.length
    ? await db
        .select()
        .from(variants)
        .where(and(or(inArray(variants.id, variantIds), inArray(variants.productId, unpicked)), offered))
    : [];

  const byProduct = new Map(prods.map((p) => [p.id, p]));
  const catalog = await addOnCatalog(prods.flatMap((p) => p.addOns.map((a) => a.productId)), cart.id);
  const byVariant = new Map(vars.map((v) => [v.id, v]));

  const priced: PricedLine[] = [];
  for (const line of rows) {
    const product = byProduct.get(line.productId);
    const options = line.variantId == null ? vars.filter((v) => v.productId === line.productId) : [];
    // The only one there is needs no picking. Between several, nothing here guesses.
    const variant = line.variantId != null ? byVariant.get(line.variantId) : options.length === 1 ? options[0] : null;
    const issues: LineIssue[] = [];

    if (!product || !product.enabled) {
      // The line stays visible at zero rather than vanishing: an item silently
      // disappearing from a cart is worse than one marked unavailable.
      priced.push({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        title: product?.name ?? "Unavailable item",
        variantTitle: null,
        sku: product?.sku ?? null,
        quantity: line.quantity,
        unitPriceMinor: 0,
        addOns: [],
        optionalAddOns: [],
        lineTotalMinor: 0,
        currency: cart.currency,
        grantsMembership: false,
        issues: [
          product
            ? { code: "unavailable", reason: "no longer for sale", cause: "not_for_sale" }
            : { code: "unavailable", reason: "removed", cause: "removed" },
        ],
      });
      continue;
    }
    if (!variant && (line.variantId != null || options.length > 1)) {
      priced.push({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        title: product.name,
        variantTitle: null,
        sku: product.sku,
        quantity: line.quantity,
        unitPriceMinor: 0,
        addOns: [],
        optionalAddOns: [],
        lineTotalMinor: 0,
        currency: cart.currency,
        grantsMembership: false,
        issues: [
          line.variantId != null
            ? { code: "unavailable", reason: "this option is no longer offered", cause: "option_gone" }
            : { code: "unavailable", reason: "it comes in options and none is chosen", cause: "option_needed" },
        ],
      });
      continue;
    }

    /**
     * Priced in another currency since it was added. Its number would be charged
     * in the cart's: ¥1,500 as $15.00 (D126). Added again, it is priced afresh.
     */
    if (product.currency !== cart.currency) {
      priced.push({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        title: product.name,
        variantTitle: null,
        sku: product.sku,
        quantity: line.quantity,
        unitPriceMinor: 0,
        addOns: [],
        optionalAddOns: [],
        lineTotalMinor: 0,
        currency: cart.currency,
        grantsMembership: false,
        issues: [{ code: "unavailable", reason: `now priced in ${product.currency}; remove it and add it again`, cause: "currency_changed" }],
      });
      continue;
    }

    const unitPriceMinor = unitPriceOf(product, variant ?? null);
    if (unitPriceMinor !== line.unitPriceMinorAtAdd) {
      issues.push({
        code: "price_changed",
        wasMinor: line.unitPriceMinorAtAdd,
        nowMinor: unitPriceMinor,
      });
    }

    // Mandatory add-ons are part of the item, whether or not the client asked
    // for them. Leaving one out would quote a price that cannot be fulfilled.
    const listed = renews(product) ? [] : product.addOns;
    const chosen = new Map<number, number | null>(
      line.addOnIds.map((c) => (typeof c === "number" ? [c, null] : [c.productId, c.variantId])),
    );
    for (const a of listed) if (a.mandatory && !chosen.has(a.productId)) chosen.set(a.productId, null);
    const addOns = [...chosen]
      .map(([id, variantId]) => {
        const spec = listed.find((a) => a.productId === id);
        const p = byProduct.get(id);
        if (!spec || !p || !p.enabled || renews(p)) return null;
        // Not left off: a required one is never sold without, and a chosen one was asked for.
        if (p.currency !== product.currency) {
          issues.push({
            code: "unavailable",
            reason: `its add-on "${p.name}" is priced in ${p.currency}, and one payment cannot be in two currencies`,
            cause: "add_on_currency",
            addOnId: id,
          });
          return null;
        }
        const picked = pickAddOn(catalog, p, variantId);
        // Sold with every unit of the line, so a line needs as many of each as of itself.
        if (picked.needsOption) issues.push({ code: "add_on_option", addOnId: id });
        else if (picked.left !== null && picked.left < line.quantity) {
          issues.push({ code: "insufficient_stock", available: Math.max(picked.left, 0), requested: line.quantity, addOnId: id });
        }
        const options = optionsToChoose(catalog, id, picked.needsOption);
        return {
          productId: id,
          variantId: picked.variantId,
          name: addOnName(p, picked),
          unitPriceMinor: picked.priceMinor,
          mandatory: spec.mandatory,
          ...(options ? { variants: options } : {}),
        };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null);

    const perUnit = unitPriceMinor + addOns.reduce((s, a) => s + a.unitPriceMinor, 0);

    const optionalAddOns = listed
      .filter((a) => !a.mandatory)
      .map((a) => byProduct.get(a.productId))
      .filter(
        (p): p is NonNullable<typeof p> =>
          p !== undefined &&
          p.enabled &&
          p.siteId === cart.siteId &&
          p.currency === product.currency &&
          p.requiresTierId == null &&
          !renews(p) &&
          (chosen.has(p.id) || inStock(catalog, p.id)),
      )
      .map((p) => {
        const options = optionsToChoose(catalog, p.id, pickAddOn(catalog, p, chosen.get(p.id)).needsOption);
        return {
          productId: p.id,
          name: p.name,
          unitPriceMinor: pickAddOn(catalog, p, null).priceMinor,
          ...(options ? { variants: options } : {}),
        };
      });

    if (product.trackStock && variant?.inventoryPolicy !== "continue") {
      const stock = variant
        ? await availableToSell(variant.id, cart.id)
        : Math.max(0, product.stock - ((await unitsInOpenCheckouts(db, [product.id], cart.id)).get(product.id) ?? 0));
      if (stock < line.quantity) {
        issues.push({ code: "insufficient_stock", available: stock, requested: line.quantity });
      }
    }

    priced.push({
      id: line.id,
      productId: line.productId,
      variantId: variant?.id ?? null,
      title: variant ? `${product.name} — ${variant.title}` : product.name,
      variantTitle: variant?.title ?? null,
      sku: variant?.sku ?? product.sku,
      quantity: line.quantity,
      unitPriceMinor,
      addOns,
      optionalAddOns,
      lineTotalMinor: perUnit * line.quantity,
      currency: product.currency,
      grantsMembership: [product, ...addOns.map((a) => byProduct.get(a.productId))].some(
        (p) => p?.grantsTierId != null && !renews(p),
      ),
      issues,
    });
  }

  const subtotalMinor = priced.reduce((s, l) => s + l.lineTotalMinor, 0);

  /**
   * §18.5. Codes on the cart plus any automatic discounts, evaluated against the
   * catalog. A rejected code carries **why** — an expired code, a below-minimum
   * cart, and a typo are three different problems and only one is the shopper's
   * fault.
   */
  const evaluation = await evaluateDiscounts({
    siteId: cart.siteId,
    codes: cart.discountCodes,
    lines: priced.map((l) => {
      const product = byProduct.get(l.productId);
      return { productId: l.productId, lineTotalMinor: l.lineTotalMinor, renews: !!product && renews(product) };
    }),
    subtotalMinor,
    currency: cart.currency,
    customerId: cart.customerId,
    email: cart.email,
    cartId: cart.id,
  });

  const discount: MoneyComponent =
    evaluation.applied.length > 0
      ? {
          amountMinor: evaluation.totalDiscountMinor,
          state: "calculated",
          note: evaluation.applied.map((a) => a.code ?? a.title).join(", "),
        }
      : { amountMinor: 0, state: "none" };

  /**
   * §18.6. Shipping is quoted from the merchant's own zones and rates. Each
   * unquotable case keeps its own state and reason — "no zones configured", "we
   * do not ship there", and "nothing here needs shipping" are three different
   * situations, and only the last one is genuinely free.
   */
  const { rate, quote } = await selectedRate({
    siteId: cart.siteId,
    lines: priced,
    address: cart.shippingAddress ?? null,
    subtotalMinor,
    currency: cart.currency,
    shippingRateId: cart.shippingRateId,
  });

  let shipping: MoneyComponent;
  if (quote.state === "not_required") {
    shipping = {
      amountMinor: 0,
      state: "none",
      note: "Nothing in this cart requires shipping.",
      noteWording: { id: "shipNothing", vars: {} },
    };
  } else if (rate) {
    /**
     * A `free_shipping` discount zeroes the rate rather than removing it: the
     * shopper still picks a service, and the merchant's records still show which
     * one was used and what it would have cost.
     */
    shipping = evaluation.freeShipping
      ? {
          amountMinor: 0,
          state: "calculated",
          note: `${rate.name} (${rate.zoneName}) — free shipping applied`,
          noteWording: { id: "shipFreeApplied", vars: { rate: rate.name, zone: rate.zoneName } },
        }
      : {
          amountMinor: rate.priceMinor,
          state: "calculated",
          note: `${rate.name} (${rate.zoneName})`,
        };
  } else if (quote.state === "quoted") {
    // Rates exist and the shopper simply has not picked one yet. Not a
    // misconfiguration — but not a chargeable total either.
    shipping = {
      amountMinor: 0,
      state: "not_configured",
      note: `Select a shipping rate: ${quote.rates.map((r) => r.name).join(", ")}.`,
      noteWording: { id: "shipSelectRate", vars: { rates: quote.rates.map((r) => r.name).join(", ") } },
    };
  } else {
    shipping = {
      amountMinor: 0,
      state: "not_configured",
      note: quote.reason,
      noteWording: quote.reasonWording,
    };
  }

  /**
   * §18.6. Tax comes from the store's own settings. A store that has configured
   * nothing gets `none` with its listed prices treated as tax-inclusive — the
   * D33 default, now an explicit setting rather than a hardcoded assumption.
   *
   * Delivery is passed beside the lines rather than inside them: Stripe decides
   * whether a jurisdiction taxes it, and a manual rate taxes it in proportion to
   * the goods it taxes. Leaving it out would under-collect on every shipped order.
   *
   * **The lines go over net of discount.** Tax is charged on what the shopper
   * actually pays, so quoting list prices would over-collect on every discounted
   * order. Each line is net of its **own** discount, which is also what its order
   * line records, so the tax base and the order cannot disagree by a penny.
   *
   * `taxable: false` (the variant's, or the product's when it has none) is the merchant's own statement that a variant is
   * not taxed, and both engines honour it (D60). It travels as Stripe's
   * non-taxable product code rather than by dropping the line — a line Stripe
   * never sees is also a line missing from the transaction that backs the
   * merchant's filing.
   */
  const lineDiscounts = evaluation.lineDiscountsMinor;
  const step = chargeStep(cart.currency);
  // A line whose product is gone costs nothing, so how it is taxed does not matter.
  const lineTaxCodes = priced.map((l) =>
    stripeTaxCode(byVariant.get(l.variantId ?? -1) ?? byProduct.get(l.productId) ?? { taxable: true }),
  );
  const taxable = priced.map((l, i) =>
    taxableParts({
      id: l.id,
      quantity: l.quantity,
      subtotalMinor: l.lineTotalMinor,
      discountMinor: lineDiscounts[i],
      taxCode: lineTaxCodes[i],
      addOns: l.addOns.map((a) => ({
        productId: a.productId,
        unitPriceMinor: a.unitPriceMinor,
        taxCode: addOnTaxCode(catalog, byProduct.get(a.productId)!, a.variantId),
      })),
      step,
    }),
  );

  const taxResult = await calculateTax({
    siteId: cart.siteId,
    cartId: cart.id,
    address: cart.shippingAddress ?? null,
    lines: taxable.flat(),
    shippingMinor: shipping.amountMinor,
    currency: cart.currency,
  });
  const { lineTaxes } = taxResult;
  /** Stripe Tax may answer with a fraction of a króna, which could not then be charged (D136). */
  const taxMinor = roundToCharge(taxResult.amountMinor, cart.currency);
  const taxes = taxByLine(
    taxMinor,
    lineTaxes ? taxable.map((parts) => parts.reduce((n, p) => n + (lineTaxes[p.reference] ?? 0), 0)) : null,
    priced.map((l, i) => l.lineTotalMinor - lineDiscounts[i]),
    step,
  );
  const tax: TaxComponent = {
    amountMinor: taxMinor,
    state: taxResult.state,
    note: taxResult.note,
    noteWording: taxResult.noteWording,
    /**
     * Carried through rather than dropped. On a tax-inclusive store this is the
     * only place the tax figure appears at all — `amountMinor` is zero
     * there by design, because the tax is already inside the listed price.
     */
    breakdown: taxResult.breakdown ?? [],
  };

  /**
   * `totalState` answers one question: **is this an amount someone can safely be
   * charged?** It is not a summary of whether every component computed.
   *
   * An unapplied discount does not make it unsafe. The shopper pays the list
   * price — the correct price for the goods — and has been told plainly that
   * their code did nothing. Blocking checkout there would refuse a valid sale
   * over a code the store never offered, which is how a shopper who typed a
   * guess gets locked out of buying.
   *
   * An uncalculated shipping cost is different in kind. The cost is real and
   * someone pays it; charging zero means the merchant does, silently, without
   * agreeing to it. That is the case worth refusing over.
   *
   * Tax joins it once a store has opted in. A merchant who selected a tax
   * provider is telling us they collect tax; completing a sale without it
   * leaves them owing money they never charged. A store on `provider: "none"`
   * returns `none`, not `not_configured`, and is unaffected.
   */
  const totalState =
    shipping.state === "not_configured" || tax.state === "not_configured"
      ? "provisional"
      : "final";

  return {
    currency: cart.currency,
    lines: priced,
    subtotalMinor,
    discount,
    tax,
    shipping,
    shippingRates: quote.state === "quoted" ? quote.rates : [],
    shippingState: quote.state,
    shippingMethod: rate?.name ?? null,
    discounts: evaluation.applied,
    rejectedCodes: evaluation.rejected,
    totalMinor:
      subtotalMinor - discount.amountMinor + tax.amountMinor + shipping.amountMinor,
    totalState,
    taxCalculationId: taxResult.calculationId ?? null,
    nothingTaxable: nothingTaxable(taxable.flat()),
    renewal: renewalOf(
      priced.map((l) => byProduct.get(l.productId)?.grantsRenewalInterval ?? "none"),
      subtotalMinor,
      evaluation.applied,
    ),
    lineTaxCodes,
    lineMoney: priced.map((_, i) => ({
      discountMinor: lineDiscounts[i],
      taxMinor: taxes[i],
      ...(taxResult.calculationId ? { taxReferences: taxable[i].map((p) => p.reference) } : {}),
    })),
    issues: priced.flatMap((l) => l.issues.filter((i) => i.code !== "price_changed")),
  };
}

/** Later payments keep only the discounts the merchant let run on every one. */
function renewalOf(
  intervals: ("none" | "month" | "year")[],
  subtotalMinor: number,
  applied: DiscountEvaluation["applied"],
): PricedCart["renewal"] {
  const interval = intervals.find((i) => i !== "none");
  if (!interval) return null;
  const lasting = applied.reduce((n, a) => n + (a.renewingMemberships === "every" ? a.amountMinor : 0), 0);
  return { interval, amountMinor: subtotalMinor - lasting };
}

/**
 * Freezes a priced cart's lines onto a checkout session (§18.7).
 *
 * Only the fields an order needs, and only the ones that must not move: the
 * catalog is free to change after this, and what the shopper bought is not.
 * `subtotalMinor` here sums to the session's own `subtotalMinor` by
 * construction — both come from the same `PricedCart`.
 */
export function snapshotLines(priced: PricedCart): CheckoutLineSnapshot[] {
  return priced.lines.map((l, i) => ({
    ...priced.lineMoney[i],
    productId: l.productId,
    variantId: l.variantId,
    title: l.title,
    variantTitle: l.variantTitle,
    sku: l.sku,
    quantity: l.quantity,
    unitPriceMinor: l.unitPriceMinor,
    subtotalMinor: l.lineTotalMinor,
    addOns: l.addOns.map((a) => ({
      productId: a.productId,
      variantId: a.variantId,
      name: a.name,
      unitPriceMinor: a.unitPriceMinor,
    })),
  }));
}

/**
 * The currency a product sells in, used to fix a cart's currency on first add.
 * Mixed-currency carts are refused rather than converted (`addLine`). The rates in
 * `exchange_rates` count sales toward Markii's threshold and never set a price.
 */
export async function productCurrency(productId: number): Promise<string | null> {
  const [row] = await db
    .select({ currency: products.currency })
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  return row?.currency ?? null;
}

/** A product on a given store, or null. Cart writes must never cross stores. */
export async function productOnSite(siteId: number, productId: number) {
  const [row] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.siteId, siteId)))
    .limit(1);
  return row ?? null;
}
