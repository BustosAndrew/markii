import "server-only";

import { asc, eq, inArray } from "drizzle-orm";
import { carts, db, productOptions, products, variants } from "@/lib/db";
import { applyProduct, renamedTitle, translatedVariantTitle, translateOptions, type NamedInLanguage as Named, type OptionSource } from "./content";
import { translationsFor } from "./queries";
import { requestedLanguage } from "./request";

/**
 * The language a storefront **API** request was made in (`/fr/api/cart`), when
 * the store offers it — or null for the store's own language. The pages get
 * this from `loadSite`; a route handler that never calls it asks here, with the
 * same rule: a language the store does not offer is the store's own language.
 * Unlike a page it is never a 404, because a cart must keep working whatever
 * prefix the island happened to call it under.
 */
export async function shopperLanguage(site: { defaultLanguage: string; languages: string[] | null }): Promise<string | null> {
  const requested = await requestedLanguage();
  if (!requested || requested === site.defaultLanguage) return null;
  return (site.languages ?? []).includes(requested) ? requested : null;
}

/**
 * Write down the language a cart was last used in (`carts.language`, migration
 * 0058) — what its recovery email and the order it becomes are written in.
 * **Last used, not first**: a shopper who switches to French and checks out
 * gets French mail. Called on the cart's writes and when checkout opens, never
 * on a read, and only when it changed.
 */
export async function rememberCartLanguage<C extends { id: number; language: string | null }>(
  cart: C,
  language: string | null,
): Promise<C> {
  if (cart.language === language) return cart;
  await db.update(carts).set({ language }).where(eq(carts.id, cart.id));
  return { ...cart, language };
}

/**
 * What a product and its variants are called in `language`, for the products
 * that have a translation there. One loader for cart lines and order lines, so
 * the two cannot disagree about what "Marine / L" is.
 */
async function productNamer(siteId: number, language: string, items: { productId: number | null; variantId: number | null }[]) {
  const translations = await translationsFor(siteId, language, "product");
  const productIds = [...new Set(items.map((l) => l.productId))].filter(
    (id): id is number => id != null && translations.has(id),
  );
  if (productIds.length === 0) return null;

  const variantIds = items.map((l) => l.variantId).filter((id): id is number => id != null);
  const [productRows, variantRows, optionRows] = await Promise.all([
    db.select({ id: products.id, name: products.name, description: products.description }).from(products).where(inArray(products.id, productIds)),
    variantIds.length
      ? db.select({ id: variants.id, title: variants.title, optionValues: variants.optionValues }).from(variants).where(inArray(variants.id, variantIds))
      : Promise.resolve([]),
    db
      .select({ productId: productOptions.productId, name: productOptions.name, position: productOptions.position, values: productOptions.values })
      .from(productOptions)
      .where(inArray(productOptions.productId, productIds))
      .orderBy(asc(productOptions.position)),
  ]);
  const productById = new Map(productRows.map((p) => [p.id, p]));
  const variantById = new Map(variantRows.map((v) => [v.id, v]));
  const optionsOf = new Map<number, (OptionSource & { position: number })[]>();
  for (const o of optionRows) optionsOf.set(o.productId, [...(optionsOf.get(o.productId) ?? []), o]);

  return {
    product(productId: number | null): Named | null {
      const product = productId != null ? productById.get(productId) : undefined;
      const fields = productId != null ? translations.get(productId) : undefined;
      if (!product || !fields) return null;
      return { original: product.name, translated: applyProduct(product, fields).name };
    },
    variant(productId: number | null, variantId: number | null): Named | null {
      const variant = variantId != null ? variantById.get(variantId) : undefined;
      const fields = productId != null ? translations.get(productId) : undefined;
      if (productId == null || !variant || !fields) return null;
      const options = translateOptions(optionsOf.get(productId) ?? [], fields);
      return { original: variant.title, translated: translatedVariantTitle(variant.optionValues, options, variant.title) };
    },
  };
}

type AddOnOptions = { productId: number; variants?: { id: number; title: string }[] };
type AddOnName = AddOnOptions & { name: string; variantId?: number | null };
type Namer = NonNullable<Awaited<ReturnType<typeof productNamer>>>;

const optionItems = (a: AddOnOptions) => (a.variants ?? []).map((v) => ({ productId: a.productId, variantId: v.id }));

function titleOptions<A extends AddOnOptions>(names: Namer, a: A): A {
  if (!a.variants) return a;
  return { ...a, variants: a.variants.map((v) => ({ ...v, title: names.variant(a.productId, v.id)?.translated ?? v.title })) };
}

/** Add-ons with their options' titles in the shopper's language. Their names are the caller's. */
export async function translateAddOnOptions<A extends AddOnOptions>(siteId: number, language: string | null, addOns: A[]): Promise<A[]> {
  const items = addOns.flatMap(optionItems);
  if (!language || items.length === 0) return addOns;
  const names = await productNamer(siteId, language, items);
  return names ? addOns.map((a) => titleOptions(names, a)) : addOns;
}

type Line = { productId: number; variantId: number | null; title: string; addOns?: AddOnName[]; optionalAddOns?: AddOnName[] };

/**
 * Cart lines named in the shopper's language (D55): the product's translated
 * name, and the variant rebuilt from its translated option values ("Marine /
 * L"). **Display only, applied to the response and never to pricing** — the
 * order a cart becomes snapshots the store's own names, because that record is
 * the merchant's.
 *
 * A line is renamed only while its title is still the shape pricing gives it
 * (`renamedTitle`).
 */
export async function translateCartLines<L extends Line>(siteId: number, language: string | null, lines: L[]): Promise<L[]> {
  if (!language || lines.length === 0) return lines;
  // Add-ons are products too, and are named beside the line they ride on.
  const addOnItems = lines.flatMap((l) =>
    [...(l.addOns ?? []), ...(l.optionalAddOns ?? [])].flatMap((a) => [
      { productId: a.productId, variantId: a.variantId ?? null },
      ...optionItems(a),
    ]),
  );
  const names = await productNamer(siteId, language, [...lines, ...addOnItems]);
  if (!names) return lines;
  return lines.map((line) => {
    const product = names.product(line.productId);
    const title = product ? renamedTitle(line.title, product, names.variant(line.productId, line.variantId)) : line.title;
    // Renamed only while the name is still the product's own, as a title is.
    const rename = <A extends AddOnName>(a: A): A => {
      const named = names.product(a.productId);
      const titled = titleOptions(names, a);
      return named ? { ...titled, name: renamedTitle(a.name, named, names.variant(a.productId, a.variantId ?? null)) } : titled;
    };
    const addOns = line.addOns?.map(rename);
    const optionalAddOns = line.optionalAddOns?.map(rename);
    return { ...line, title, ...(addOns ? { addOns } : {}), ...(optionalAddOns ? { optionalAddOns } : {}) };
  });
}

type OrderLineNames = { productId: number | null; variantId: number | null; title: string; variantTitle: string | null };

/**
 * An order's lines named in the language it was bought in (`orders.language`),
 * **for its mail only**. The stored lines keep the store's own names — they are
 * the merchant's record, and what the dashboard shows.
 *
 * Same rule as the cart (`renamedTitle` — an order line snapshots the cart's
 * `name — variant` title), so an order whose product has since been renamed
 * reads as it was sold rather than as a translation of something else.
 */
export async function translateOrderLines<L extends OrderLineNames>(
  siteId: number | null,
  language: string | null,
  lines: L[],
): Promise<L[]> {
  if (siteId == null || !language || lines.length === 0) return lines;
  const names = await productNamer(siteId, language, lines);
  if (!names) return lines;
  return lines.map((line) => {
    const product = names.product(line.productId);
    if (!product) return line;
    const variant = names.variant(line.productId, line.variantId);
    return {
      ...line,
      title: renamedTitle(line.title, product, variant),
      variantTitle: variant && line.variantTitle === variant.original ? variant.translated : line.variantTitle,
    };
  });
}
