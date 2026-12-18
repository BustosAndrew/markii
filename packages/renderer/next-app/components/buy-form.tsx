import { formatPrice } from "@markii/renderer/format";
import { fill, type StoreLabels } from "@markii/renderer/i18n";
import { languagePrefix } from "../lib/language";
import type { ProductDetailJson } from "../lib/markii";

/**
 * Add to cart, as a plain form — no client JavaScript. It posts to this
 * app's `/cart/add` in the page's language, whose server builds the cart on
 * Markii (as the signed-in shopper, when there is one) and sends the shopper
 * to the store's hosted checkout to pay.
 *
 * The choices are the variants by their titles, which Markii sends in the
 * page's language; what is posted is the variant's id, the same in every one.
 */
export function BuyForm({
  product,
  lang,
  labels,
  locked,
  error,
  locale,
}: {
  product: ProductDetailJson;
  lang: string;
  labels: StoreLabels;
  locked: boolean;
  error?: string;
  /** The page language's `Intl` locale, for the add-on prices. */
  locale?: string;
}) {
  // A variant the merchant sells past zero can be bought at any stock level — the cart accepts it.
  const canSell = (v: ProductDetailJson["variants"][number]) => v.available > 0 || v.continueSelling === true;
  const sellable = product.variants.length > 0 ? product.variants.filter(canSell) : null;
  const soldOut = sellable ? sellable.length === 0 : product.stock <= 0;
  // One option names the choice ("Couleur"); several are a combination, under a plain "Option".
  const optionLabel = product.options.length === 1 ? (product.options[0].label ?? product.options[0].name) : labels.product.option;
  return (
    <form className="sf-buy" method="post" action={`${languagePrefix(lang)}/cart/add`}>
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="slug" value={product.slug} />
      {sellable && product.variants.length > 1 ? (
        <label>
          {optionLabel}{" "}
          <select name="variantId" defaultValue={sellable[0]?.id}>
            {product.variants.map((v) => (
              <option key={v.id} value={v.id} disabled={!canSell(v)}>
                {v.title}
                {canSell(v) ? "" : ` — ${labels.product.outOfStock}`}
              </option>
            ))}
          </select>
        </label>
      ) : sellable?.[0] ? (
        <input type="hidden" name="variantId" value={sellable[0].id} />
      ) : null}
      {/* Ticked ones post as repeated `addOnIds`; the cart charges them per unit. */}
      {(product.optionalAddOns ?? []).map((a) => (
        <label key={a.productId}>
          <input type="checkbox" name="addOnIds" value={a.productId} />{" "}
          {fill(labels.product.optionalAddOn, { name: a.name, price: formatPrice(a.priceMinor, product.currency, locale) })}
        </label>
      ))}
      <label>
        {labels.product.quantity} <input type="number" name="quantity" min={1} max={99} defaultValue={1} />
      </label>
      {error ? (
        <p role="alert" className="sf-muted">
          {error}
        </p>
      ) : null}
      <button type="submit" className="sf-button" disabled={locked || soldOut}>
        {locked ? labels.members.membersOnly : soldOut ? labels.product.outOfStock : labels.product.addToCart}
      </button>
    </form>
  );
}
