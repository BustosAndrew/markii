import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { variantStockJson, type StorefrontProduct } from "@/lib/commerce/live-stock";
import { offered } from "@/lib/commerce/offered";
import { levelsForVariants } from "@/lib/commerce/queries";
import { db, membershipTiers, productOptions, variants } from "@/lib/db";
import { publicGtin } from "@/lib/gtin";
import { translatedVariantTitle, translateOptions } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import { contentLanguage, type SiteData } from "@/lib/storefront";
import { regularPriceOf } from "@markii/renderer/money";
import { addOnsFor } from "./add-ons";
import { productsById } from "./catalogue";
import { productJson, type StorefrontProductDetailJson } from "./read-api";

/**
 * One product with its options, variants and add-ons, as a store publishes it. The
 * read API answers with this, and the Test Lab's assistant reads it (D162), so what
 * it is tested on is what an assistant outside really gets.
 */
export async function productDetailJson(data: SiteData, product: StorefrontProduct): Promise<StorefrontProductDetailJson> {
  const [options, variantRows] = await Promise.all([
    db.select().from(productOptions).where(eq(productOptions.productId, product.id)).orderBy(asc(productOptions.position)),
    db.select().from(variants).where(and(eq(variants.productId, product.id), offered)).orderBy(asc(variants.position)),
  ]);
  const levels = await levelsForVariants(variantRows.map((v) => v.id));
  const [tier] = product.requiresTierId
    ? await db
        .select({ id: membershipTiers.id, name: membershipTiers.name })
        .from(membershipTiers)
        .where(and(eq(membershipTiers.id, product.requiresTierId), eq(membershipTiers.siteId, data.site.id)))
        .limit(1)
    : [];

  // Labels in the request's language, as the product page shows them; the
  // values a variant is matched on stay the original's (D55).
  const language = contentLanguage(data);
  const fields = language ? (await translationsFor(data.site.id, language, "product")).get(product.id) : undefined;
  const shownOptions = translateOptions(
    options.map((o) => ({ name: o.name, position: o.position, values: o.values })),
    fields,
  );
  // What the cart charges with it, named in the request's language.
  const names = language ? await productsById(data, product.addOns.map((a) => a.productId)) : undefined;
  const [addOns, related] = await Promise.all([
    addOnsFor(data.site.id, product, names, language),
    productsById(data, product.suggestedProductIds),
  ]);
  return {
    ...productJson(data, product),
    ...(addOns.blocked ? { inStock: false } : {}),
    blockedBy: addOns.blocked ? "add_on_currency" : null,
    requiresTier: tier ?? null,
    options: shownOptions,
    variants: variantRows.map((v) => ({
      id: v.id,
      title: fields ? translatedVariantTitle(v.optionValues, shownOptions, v.title) : v.title,
      optionValues: v.optionValues,
      priceMinor: v.priceMinor,
      compareAtMinor: regularPriceOf(v.priceMinor, v.compareAtMinor),
      gtin: publicGtin(v.barcode),
      ...variantStockJson(product, v, (levels.get(v.id) ?? []).reduce((sum, row) => sum + row.available, 0)),
      ...(addOns.blocked ? { inStock: false } : {}),
    })),
    requiredAddOns: addOns.required,
    optionalAddOns: addOns.optional,
    relatedProducts: related.map((p) => productJson(data, p)),
  };
}
