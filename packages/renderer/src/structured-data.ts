import { decimalMinor } from "./money";
import { schemaAvailability } from "./stock";
import { plainText } from "./views";

/** One way a product is sold — a variant, priced and stocked as checkout reads it. */
export type OfferVariant = {
  id: number;
  title: string;
  sku?: string | null;
  /** The currency's own minor unit — what the cart and the agent checkout charge for it. */
  priceMinor: number;
  /** What it can still sell; negative when oversold. */
  available: number;
  /** Inventory policy `continue` — buyable at any stock. */
  continueSelling: boolean;
};

/**
 * A product's Schema.org `Product` JSON-LD — what buying agents read off a
 * product page. **One builder for Markii's product route and an exported
 * store's** (D53), so the structured data an agent finds cannot depend on who
 * is hosting the page. `lib/generators.ts` `productJsonLd` is this, typed.
 *
 * **A product with variants is offered at its variants' prices**, never its
 * own: checkout charges the variant's `priceMinor`, and nothing keeps the
 * product's price in step with it. One variant is one `Offer`; several are an
 * `AggregateOffer` carrying an `Offer` per variant, each with the variant id as
 * its `identifier` — the `variantId` the agent checkout takes.
 *
 * Route-level, never a block: no design can remove it.
 */
export function productStructuredData(
  product: {
    name: string;
    slug: string;
    description?: string | null;
    images: string[];
    sku?: string | null;
    /** The currency's own minor unit (D50). */
    priceCents: number;
    currency: string;
    stock: number;
    continueSelling?: boolean;
    /** In the order the store lists them. Absent or empty: the product's own price is the offer. */
    variants?: OfferVariant[];
    /**
     * Add-ons the cart always charges with this product (`./add-ons`). Each
     * offer's price includes them, as checkout does, and a
     * `CompoundPriceSpecification` names the parts.
     */
    requiredAddOns?: { name: string; priceMinor: number }[];
    /**
     * Add-ons a buyer may choose, listed as Schema.org `addOn` offers ("can
     * only be obtained in combination with the first base offer"), each naming
     * its product id as `itemOffered.productID` — what checkout's `addOnIds`
     * takes. Not in any offer's price: nobody is charged one unasked.
     */
    optionalAddOns?: { productId: number; name: string; priceMinor: number }[];
  },
  storeName: string,
  baseUrl: string,
) {
  const url = `${baseUrl}/p/${product.slug}`;
  const seller = { "@type": "Organization" as const, name: storeName };
  const variants = product.variants ?? [];
  const addOns = product.requiredAddOns ?? [];
  const addOnMinor = addOns.reduce((sum, a) => sum + a.priceMinor, 0);
  const money = (minor: number) => decimalMinor(minor, product.currency);
  /** What one is charged at — the item and every required add-on — and, with add-ons, its parts. */
  const priced = (itemMinor: number, itemName: string) => ({
    price: money(itemMinor + addOnMinor),
    priceSpecification: addOns.length
      ? {
          "@type": "CompoundPriceSpecification" as const,
          price: money(itemMinor + addOnMinor),
          priceCurrency: product.currency,
          priceComponent: [
            { "@type": "UnitPriceSpecification" as const, name: itemName, price: money(itemMinor), priceCurrency: product.currency },
            ...addOns.map((a) => ({
              "@type": "UnitPriceSpecification" as const,
              name: a.name,
              price: money(a.priceMinor),
              priceCurrency: product.currency,
            })),
          ],
        }
      : undefined,
  });
  const offerFor = (v: OfferVariant) => ({
    "@type": "Offer" as const,
    name: v.title,
    identifier: String(v.id),
    sku: v.sku ?? undefined,
    ...priced(v.priceMinor, variants.length === 1 ? product.name : `${product.name} — ${v.title}`),
    priceCurrency: product.currency,
    availability: schemaAvailability({ stock: Math.max(0, v.available), continueSelling: v.continueSelling }),
    url,
    seller,
  });
  const prices = variants.map((v) => v.priceMinor);
  const offers =
    variants.length === 0
      ? {
          "@type": "Offer" as const,
          // The currency's own decimals, as the price is charged.
          ...priced(product.priceCents, product.name),
          priceCurrency: product.currency,
          availability: schemaAvailability(product),
          url,
          seller,
        }
      : variants.length === 1
        ? // Its title is the product's own ("Default"), so it is not repeated.
          { ...offerFor(variants[0]), name: undefined, sku: variants[0].sku ?? product.sku ?? undefined }
        : {
            "@type": "AggregateOffer" as const,
            lowPrice: money(Math.min(...prices) + addOnMinor),
            highPrice: money(Math.max(...prices) + addOnMinor),
            priceCurrency: product.currency,
            offerCount: variants.length,
            availability: schemaAvailability(product),
            url,
            seller,
            offers: variants.map(offerFor),
          };
  const optional = (product.optionalAddOns ?? []).map((a) => ({
    "@type": "Offer" as const,
    name: a.name,
    price: money(a.priceMinor),
    priceCurrency: product.currency,
    itemOffered: { "@type": "Product" as const, name: a.name, productID: String(a.productId) },
  }));
  if (optional.length) Object.assign(offers, { addOn: optional });
  return {
    "@context": "https://schema.org" as const,
    "@type": "Product" as const,
    name: product.name,
    description: plainText(product.description) || undefined,
    image: product.images.length ? product.images : undefined,
    sku: product.sku ?? undefined,
    url,
    offers,
  };
}

/**
 * A collection page's Schema.org `CollectionPage`, carrying an `ItemList` of
 * the products' URLs in the collection's order, so an agent reads the set
 * without crawling each card. Route-level, like the product's.
 */
export function collectionStructuredData(
  collection: { title: string; handle: string; description?: string | null },
  items: { name: string; slug: string }[],
  baseUrl: string,
) {
  return {
    "@context": "https://schema.org" as const,
    "@type": "CollectionPage" as const,
    name: collection.title,
    description: plainText(collection.description) || undefined,
    url: `${baseUrl}/collections/${collection.handle}`,
    mainEntity: {
      "@type": "ItemList" as const,
      numberOfItems: items.length,
      itemListElement: items.map((p, i) => ({
        "@type": "ListItem" as const,
        position: i + 1,
        url: `${baseUrl}/p/${p.slug}`,
        name: p.name,
      })),
    },
  };
}
