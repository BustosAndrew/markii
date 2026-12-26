import { inArray } from "drizzle-orm";
import { licenceKeys, products, variants, type DbHandle, type Order, type OrderLine } from "../db";
import { soldVariants } from "./add-ons";
import { classifyProducts } from "./product-class";

/**
 * What an order still has to send (§18.7, D92).
 *
 * Whether a line ships is decided once, at the sale, and kept on it
 * (`order_lines.requires_shipping`): a merchant who later changes the product
 * must not have old orders come back asking for a parcel. The order's status is
 * worked out from its lines by {@link fulfillmentStatusOf}, everywhere it moves.
 */

type SoldLine = Parameters<typeof soldVariants>[0][number];

/**
 * Whether each line has something to send, in order. A line ships if its item or
 * any add-on on it does.
 *
 * A variant says for itself. A product without one may never have been asked
 * (D88): then it ships unless it is a download, a licence key or a membership.
 * Shipping is the safer guess, because a parcel nobody was told to send is worse
 * than one line too many on the packing list.
 */
export async function linesShip(handle: DbHandle, lines: SoldLine[]): Promise<boolean[]> {
  const sold = soldVariants(lines);
  const variantIds = [...new Set(sold.flatMap((s) => (s.variantId != null ? [s.variantId] : [])))];
  const productIds = [...new Set(sold.map((s) => s.productId))];
  if (productIds.length === 0) return lines.map(() => true);

  const vars = variantIds.length
    ? await handle
        .select({ id: variants.id, requiresShipping: variants.requiresShipping })
        .from(variants)
        .where(inArray(variants.id, variantIds))
    : [];
  const prods = await handle
    .select({ id: products.id, requiresShipping: products.requiresShipping })
    .from(products)
    .where(inArray(products.id, productIds));
  const classOf = await classifyProducts(handle, productIds);
  const keyed = await handle
    .selectDistinct({ id: licenceKeys.productId })
    .from(licenceKeys)
    .where(inArray(licenceKeys.productId, productIds));

  const byVariant = new Map(vars.map((v) => [v.id, v.requiresShipping]));
  const byProduct = new Map(prods.map((p) => [p.id, p.requiresShipping]));
  const digital = (id: number) => classOf.get(id) === "digital" || keyed.some((k) => k.id === id);

  return lines.map((line) =>
    soldVariants([line]).some(
      (s) =>
        (s.variantId != null ? byVariant.get(s.variantId) : undefined) ??
        byProduct.get(s.productId) ??
        !digital(s.productId),
    ),
  );
}

type FulfillableLine = Pick<OrderLine, "quantity" | "quantityFulfilled" | "quantityRefunded"> & {
  /** Null on lines from before it was recorded: treated as shipping. */
  requiresShipping: boolean | null;
};

/** Units of a line still to send. A refunded unit is not owed, and neither is a download. */
export function unitsToShip(line: FulfillableLine): number {
  if (line.requiresShipping === false) return 0;
  return Math.max(line.quantity - line.quantityFulfilled - line.quantityRefunded, 0);
}

/**
 * An order's fulfilment status from its lines. Nothing left to send reads
 * `fulfilled` only if something was sent: an order refunded before it went out,
 * or one of downloads alone, is `not_required`.
 *
 * Give it at least one line. An order with none was never itemised, so there is
 * nothing to work it out from.
 */
export function fulfillmentStatusOf(lines: FulfillableLine[]): Order["fulfillmentStatus"] {
  const sent = lines.some((l) => l.quantityFulfilled > 0);
  if (lines.every((l) => unitsToShip(l) === 0)) return sent ? "fulfilled" : "not_required";
  return sent ? "partially_fulfilled" : "unfulfilled";
}
