import { formatPriceRange } from "./format";
import { labelsFor, type StoreLabels } from "./i18n";
import { stockLine, type StockFacts } from "./stock";

/**
 * A product as a card in a grid — the fixed storefront's listings and the
 * builder's product grids draw the same one (`components/storefront/
 * product-card.tsx` re-exports it). Plain markup, no state, no data access:
 * part of the drawing code (D53).
 */
export function ProductCard({
  name,
  href,
  priceCents,
  priceMaxCents,
  currency,
  availability,
  imageUrl,
  showPrice = true,
  labels = labelsFor(undefined).product,
  locale,
}: {
  name: string;
  href: string;
  priceCents: number;
  /** The dearest variant's price when they differ — the card shows the range. */
  priceMaxCents?: number | null;
  currency: string;
  /** The product itself, for its stock line: whether it can be bought, and what it says about it. */
  availability: StockFacts;
  imageUrl?: string | null;
  /** A builder product grid may hide prices (D51); every other caller shows them. */
  showPrice?: boolean;
  /** The storefront's language (`./i18n`); English when absent. */
  labels?: StoreLabels["product"];
  /** The page language's `Intl` locale, for the price (`formatPrice`). */
  locale?: string;
}) {
  const stock = stockLine(availability, labels);
  return (
    <li>
      <a className="sf-card" href={href}>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt={name} loading="lazy" />
        ) : null}
        <h2>{name}</h2>
        {showPrice ? <p className="sf-price">{formatPriceRange(priceCents, priceMaxCents, currency, locale)}</p> : null}
        {stock ? <p className="sf-muted">{stock}</p> : null}
      </a>
    </li>
  );
}
