import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { variantStockJson } from "@/lib/commerce/live-stock";
import { levelsForVariants } from "@/lib/commerce/queries";
import { db, membershipTiers, productOptions, variants } from "@/lib/db";
import { productJson, READ_API_HEADERS, type StorefrontProductDetailJson } from "@/lib/storefront/read-api";
import { productBySlug, productsById } from "@/lib/storefront/catalogue";
import { loadReadableSite } from "@/lib/storefront/read-api-server";
import { contentLanguage } from "@/lib/storefront";
import { addOnsFor } from "@/lib/storefront/add-ons";
import { translatedVariantTitle, translateOptions } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import { offered } from "@/lib/commerce/offered";

/**
 * `GET /api/products/{slug}` on a storefront host (D53) — one enabled product
 * with its options and variants, the same reads the product page makes for its
 * variant picker, so a headless store can draw the same buy box.
 */
export const GET = handler(async (_req, { params }) => {
  const { site, slug } = await params;
  const data = await loadReadableSite(site);
  const product = await productBySlug(data, slug);
  if (!product) throw notFound("Product");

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
  const body: StorefrontProductDetailJson = {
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
      ...variantStockJson(product, v, (levels.get(v.id) ?? []).reduce((sum, row) => sum + row.available, 0)),
      ...(addOns.blocked ? { inStock: false } : {}),
    })),
    requiredAddOns: addOns.required,
    optionalAddOns: addOns.optional,
    relatedProducts: related.map((p) => productJson(data, p)),
  };
  return NextResponse.json(body, { headers: READ_API_HEADERS });
});
