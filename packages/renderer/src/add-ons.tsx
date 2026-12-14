import { formatPrice } from "./format";
import { fillNodes, type StoreLabels } from "./i18n";

/**
 * A product's required add-on, as its page shows it. The cart adds every
 * required add-on to the line whether or not the shopper chose it, so a page
 * that printed only the product's own price would quote less than checkout
 * charges. `priceMinor` is what the cart charges for one: the add-on
 * product's own stored price, never a variant's.
 */
export type RequiredAddOn = { productId: number; name: string; priceMinor: number; href?: string | null };

/** "Required add-on: Gift box (+$19.00)", one line each — drawn beside the Add to cart button on every product page. */
export function RequiredAddOns({
  addOns,
  currency,
  locale,
  labels,
}: {
  addOns: RequiredAddOn[];
  currency: string;
  locale?: string;
  labels: StoreLabels["product"];
}) {
  if (addOns.length === 0) return null;
  return (
    <>
      {addOns.map((a) => (
        <p key={a.productId} className="sf-addon sf-muted">
          {fillNodes(labels.requiredAddOn, {
            name: a.href ? <a href={a.href}>{a.name}</a> : a.name,
            price: formatPrice(a.priceMinor, currency, locale),
          })}
        </p>
      ))}
    </>
  );
}
