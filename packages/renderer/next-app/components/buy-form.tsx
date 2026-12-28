import { formatPrice } from "@markii/renderer/format";
import { fill, type StoreLabels } from "@markii/renderer/i18n";
import { isSellable } from "@markii/renderer/stock";
import { languagePrefix } from "../lib/language";
import type { AddOnJson, ProductDetailJson } from "../lib/markii";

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
  chosenVariantId = null,
  lang,
  labels,
  locked,
  error,
  locale,
}: {
  product: ProductDetailJson;
  /** The variant a link asked for: chosen to start with. */
  chosenVariantId?: number | null;
  lang: string;
  labels: StoreLabels;
  locked: boolean;
  error?: string;
  /** The page language's `Intl` locale, for the add-on prices. */
  locale?: string;
}) {
  // What the cart accepts, whether or not the store tells us how many are left.
  const canSell = (v: ProductDetailJson["variants"][number]) => isSellable({ ...v, stock: v.available });
  const sellable = product.variants.length > 0 ? product.variants.filter(canSell) : null;
  const soldOut = sellable ? sellable.length === 0 : !isSellable(product);
  // One option names the choice ("Couleur"); several are a combination, under a plain "Option".
  const optionLabel = product.options.length === 1 ? (product.options[0].label ?? product.options[0].name) : labels.product.option;
  /** Markii sends a regular price only while something is on sale. */
  const wasPrice = (minor: number | null | undefined) =>
    minor == null ? null : fill(labels.product.regularPrice, { price: formatPrice(minor, product.currency, locale) });
  const addOnOptions = (a: AddOnJson, name: string) =>
    a.variants ? (
      <select name={name} aria-label={a.name} defaultValue={(a.variants.find((v) => v.sellable) ?? a.variants[0])?.id}>
        {a.variants.map((v) => (
          <option key={v.id} value={v.id} disabled={!v.sellable}>
            {v.title}
            {a.priceMaxMinor != null ? ` (+${formatPrice(v.priceMinor, product.currency, locale)})` : ""}
            {v.sellable ? "" : ` — ${labels.product.outOfStock}`}
          </option>
        ))}
      </select>
    ) : null;
  if (product.blockedBy === "add_on_currency" && !locked) return <p className="sf-buy">{labels.product.addOnCurrency}</p>;
  return (
    <form className="sf-buy" method="post" action={`${languagePrefix(lang)}/cart/add`}>
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="slug" value={product.slug} />
      {product.variants.length < 2 && wasPrice((product.variants[0] ?? product).compareAtMinor) ? (
        <p className="sf-muted">{wasPrice((product.variants[0] ?? product).compareAtMinor)}</p>
      ) : null}
      {sellable && product.variants.length > 1 ? (
        <label>
          {optionLabel}{" "}
          <select name="variantId" defaultValue={chosenVariantId ?? sellable[0]?.id}>
            {product.variants.map((v) => (
              <option key={v.id} value={v.id} disabled={!canSell(v)}>
                {v.title}
                {wasPrice(v.compareAtMinor) ? ` — ${formatPrice(v.priceMinor, product.currency, locale)} (${wasPrice(v.compareAtMinor)})` : ""}
                {canSell(v) ? "" : ` — ${labels.product.outOfStock}`}
              </option>
            ))}
          </select>
        </label>
      ) : sellable?.[0] ? (
        <input type="hidden" name="variantId" value={sellable[0].id} />
      ) : null}
      {/* Charged whatever is posted; one that comes in options needs one picked. */}
      {(product.requiredAddOns ?? []).map((a) =>
        a.variants ? (
          <label key={a.productId}>
            {a.name} {addOnOptions(a, "addOnVariantIds")}
          </label>
        ) : null,
      )}
      {/*
        Ticked ones post as repeated `addOnIds`; the cart charges them per unit. An
        unticked one's option still posts, so it has its own name and the route
        reads it only for a ticked add-on.
      */}
      {(product.optionalAddOns ?? []).map((a) => (
        <div key={a.productId}>
          <label>
            <input type="checkbox" name="addOnIds" value={a.productId} />{" "}
            {fill(labels.product.optionalAddOn, { name: a.name, price: formatPrice(a.priceMinor, product.currency, locale) })}
          </label>{" "}
          {addOnOptions(a, `addOnVariant-${a.productId}`)}
        </div>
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
