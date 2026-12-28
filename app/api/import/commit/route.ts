import { brokenUniqueRule } from "@/lib/db/conflict";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ApiError, noteUnexpected } from "@/lib/api";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";
import { categories, db, products, sites, type Category, type Product } from "@/lib/db";
import { copyPhotos } from "@/lib/import-photos";
import { importTotals, recordImport } from "@/lib/import-record";
import { extraVariantsWarning, photosNotCopiedWarning, type PhotoNotCopied } from "@/lib/import-warnings";
import { importableCurrency } from "@/lib/importer";
import { ownSites } from "@/lib/tenancy";
import { addressFor, sameName, serializeCategories, serializeProducts, uniqueCategorySlug } from "@/lib/queries";
import { mainCurrency } from "@/lib/commerce/store-currency";
import { MAX_AMOUNT_MINOR, isChargeable } from "@markii/renderer/money";
import { slugSaysItAll, slugify } from "@/lib/slug";
import { importCommitSchema } from "@/lib/validation";

/**
 * Phase 2 of the CSV/scrape popup: the user has allocated staged items to sites
 * (and optionally categories). The same tempId may appear in several allocations —
 * that's the drag-to-duplicate behavior.
 *
 * **Variants go through the registry.** A staged item carrying `options` and
 * `variants` gets them from one `catalog.setProductOptions` invocation, as the
 * person committing — audited, permission-checked, standing-checked. The
 * product rows themselves are direct inserts rather than one
 * `catalog.createProduct` each, which would put up to 1,000 rows in the audit
 * log for one import. The import has one line there instead (D156,
 * `lib/import-record.ts`), written as soon as its products exist, and also when
 * something stops it halfway.
 *
 * **Photos are copied into the org's own storage** once the products exist, so
 * the merchant can close the store they came from. Copying comes second on
 * purpose: a request cut short leaves products with working links, never files
 * without products.
 */

export const maxDuration = 300;
/** When copying stops starting new photos, leaving time to finish and answer. */
const PHOTO_BUDGET_MS = 240_000;

export const POST = orgHandler(async (req, { orgId, session, params }) => {
  const deadline = Date.now() + PHOTO_BUDGET_MS;
  const input = importCommitSchema.parse(await req.json());

  const itemByTempId = new Map(input.items.map((i) => [i.tempId, i]));
  const categoryByTempId = new Map(input.categories.map((c) => [c.tempId, c]));
  const siteExists = new Map<number, boolean>();
  const ensureSite = async (siteId: number): Promise<boolean> => {
    if (!siteExists.has(siteId)) {
      const [s] = await db.select({ id: sites.id }).from(sites).where(and(eq(sites.id, siteId), ownSites(orgId))).limit(1);
      siteExists.set(siteId, !!s);
    }
    return siteExists.get(siteId)!;
  };

  const createdCategories: Category[] = [];
  const createdProducts: Product[] = [];
  const tempIdOf = new Map<number, string>();
  const failed: { tempId: string; reason: string }[] = [];
  /** Grid combinations the source never sold, created out of stock by the option matrix. */
  const extraVariants: { tempId: string; count: number }[] = [];
  // staged category tempId + target site → created category id
  const createdCategoryIds = new Map<string, number>();

  async function createStagedCategory(
    staged: { tempId: string; name: string },
    siteId: number,
    parentCategoryId?: number | null,
  ): Promise<number> {
    const key = `${staged.tempId}:${siteId}`;
    const existing = createdCategoryIds.get(key);
    if (existing != null) return existing;

    /**
     * Reuse a same-named category already on the site rather than duplicating
     * it. By address too, unless the address lost letters: "衣類" and "雑貨" both
     * come to "category", and every product went into the first of them (D125).
     */
    const slug = slugify(staged.name, "category");
    const named = sameName(categories.name, staged.name);
    const [present] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.siteId, siteId), slugSaysItAll(staged.name) ? or(named, eq(categories.slug, slug)) : named))
      .orderBy(desc(named), asc(categories.id))
      .limit(1);
    if (present) {
      createdCategoryIds.set(key, present.id);
      return present.id;
    }

    const [row] = await db
      .insert(categories)
      .values({
        siteId,
        parentId: parentCategoryId ?? null,
        name: staged.name,
        slug: await uniqueCategorySlug(siteId, slug),
      })
      .returning();
    createdCategories.push(row);
    createdCategoryIds.set(key, row.id);
    return row.id;
  }

  const save = async () => {
    // categories first so products can land inside them
    for (const alloc of input.allocations.filter((a) => categoryByTempId.has(a.tempId))) {
      const staged = categoryByTempId.get(alloc.tempId)!;
      if (!(await ensureSite(alloc.siteId))) {
        failed.push({ tempId: alloc.tempId, reason: `site ${alloc.siteId} does not exist` });
        continue;
      }
      if (alloc.parentCategoryId != null) {
        const [parent] = await db
          .select({ id: categories.id, siteId: categories.siteId })
          .from(categories)
          .where(eq(categories.id, alloc.parentCategoryId))
          .limit(1);
        if (!parent || parent.siteId !== alloc.siteId) {
          failed.push({
            tempId: alloc.tempId,
            reason: `parent category ${alloc.parentCategoryId} not found on site ${alloc.siteId}`,
          });
          continue;
        }
      }
      await createStagedCategory(staged, alloc.siteId, alloc.parentCategoryId);
    }

    for (const alloc of input.allocations.filter((a) => itemByTempId.has(a.tempId))) {
      const item = itemByTempId.get(alloc.tempId)!;
      if (!(await ensureSite(alloc.siteId))) {
        failed.push({ tempId: alloc.tempId, reason: `site ${alloc.siteId} does not exist` });
        continue;
      }

      let categoryId: number | null = null;
      if (alloc.categoryId != null) {
        const [cat] = await db
          .select({ id: categories.id, siteId: categories.siteId })
          .from(categories)
          .where(eq(categories.id, alloc.categoryId))
          .limit(1);
        if (!cat || cat.siteId !== alloc.siteId) {
          failed.push({
            tempId: alloc.tempId,
            reason: `category ${alloc.categoryId} not found on site ${alloc.siteId}`,
          });
          continue;
        }
        categoryId = cat.id;
      } else if (alloc.categoryTempId) {
        const staged = categoryByTempId.get(alloc.categoryTempId);
        if (!staged) {
          failed.push({
            tempId: alloc.tempId,
            reason: `unknown staged category "${alloc.categoryTempId}"`,
          });
          continue;
        }
        // the category may have been allocated to a different site than this item;
        // give the item's target site its own copy rather than dropping the item
        categoryId = await createStagedCategory(staged, alloc.siteId);
      }

      /** Re-checked here, not only at parse: this route accepts items from the client. */
      const currency = item.currency ?? (await mainCurrency(alloc.siteId));
      if (!importableCurrency(currency)) {
        failed.push({ tempId: alloc.tempId, reason: `"${currency}" is not a currency code` });
        continue;
      }
      if (![item.priceCents, item.compareAtCents ?? 0, ...(item.variants ?? []).flatMap((v) => [v.priceCents, v.compareAtCents ?? 0])].every((n) => n <= MAX_AMOUNT_MINOR && isChargeable(n, currency))) {
        failed.push({ tempId: alloc.tempId, reason: `price is too large, or more precise than ${currency} allows` });
        continue;
      }

      /**
       * A re-run of the same import recognises what it already brought in by the
       * source's own id, not only by slug — a product renamed at the source would
       * otherwise come in a second time under its new slug.
       */
      if (item.source && item.sourceId) {
        const [already] = await db
          .select({ id: products.id, name: products.name })
          .from(products)
          .where(
            and(
              eq(products.siteId, alloc.siteId),
              eq(products.importSource, item.source),
              eq(products.importSourceId, item.sourceId),
            ),
          )
          .limit(1);
        if (already) {
          failed.push({
            tempId: alloc.tempId,
            reason: `already imported on site ${alloc.siteId} as "${already.name}" (#${already.id})`,
          });
          continue;
        }
      }

      /**
       * One the source gave is kept, or refused when it is taken. One made from
       * the name is numbered when another product has it, and refused when that
       * product has the same name, which is this import being run again (D125).
       */
      const own = item.slug && item.slug !== slugify(item.name, "product") ? item.slug : null;
      const slug = own ?? (await addressFor("product", alloc.siteId, item.name)) ?? slugify(item.name, "product");
      const [taken] = await db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.siteId, alloc.siteId), eq(products.slug, slug)))
        .limit(1);
      if (taken) {
        failed.push({ tempId: alloc.tempId, reason: `duplicate slug "${slug}" on site ${alloc.siteId}` });
        continue;
      }

      /**
       * The two lookups above are the friendly answer; the unique indexes on
       * slug and on source id are the guarantee. Two commits of one import
       * racing each other both pass the lookups, and the loser lands here.
       */
      let row: Product;
      try {
        [row] = await db
          .insert(products)
          .values({
            siteId: alloc.siteId,
            categoryId,
            name: item.name,
            slug,
            description: item.description ?? null,
            priceCents: item.priceCents,
            currency,
            sku: item.sku ?? null,
            brand: item.brand ?? null,
            // With options, each variant has its own of these two.
            gtin: item.variants?.length ? null : (item.gtin ?? null),
            compareAtMinor: item.variants?.length ? null : (item.compareAtCents ?? null),
            condition: item.condition,
            stock: item.stock,
            requiresShipping: item.requiresShipping ?? null,
            weightGrams: item.weightGrams ?? null,
            images: item.images,
            importSource: item.source ?? null,
            importSourceId: item.source ? (item.sourceId ?? null) : null,
            importSourceUrl:
              item.sourceUrl && /^https?:\/\//.test(item.sourceUrl) ? item.sourceUrl : null,
            importedAt: new Date(),
          })
          .returning();
      } catch (e) {
        if (brokenUniqueRule(e) === null) throw e;
        failed.push({
          tempId: alloc.tempId,
          reason: `already imported, or slug "${slug}" taken, on site ${alloc.siteId} by a concurrent import`,
        });
        continue;
      }
      createdProducts.push(row);
      tempIdOf.set(row.id, alloc.tempId);

      if (item.options?.length && item.variants?.length) {
        try {
          const outcome = await invokeAction<{ withoutInitialValues: number }>(
            "catalog.setProductOptions",
            {
              productId: row.id,
              options: item.options.map((o, i) => ({ name: o.name, position: i, values: o.values })),
              // `priceCents` is already the currency's own minor unit (D49), so no conversion.
              defaultPriceMinor: item.priceCents,
              initialValues: item.variants.map((v) => ({
                optionValues: v.optionValues,
                priceMinor: v.priceCents,
                compareAtMinor: v.compareAtCents ?? null,
                sku: v.sku ?? null,
                barcode: v.barcode ?? null,
                requiresShipping: v.requiresShipping,
                weightGrams: v.weightGrams,
                stock: v.stock,
              })),
            },
            { actor: session.actor },
          );
          const extra = outcome.result?.withoutInitialValues ?? 0;
          if (extra > 0) extraVariants.push({ tempId: alloc.tempId, count: extra });
        } catch (e) {
          failed.push({
            tempId: alloc.tempId,
            reason: `the product was created, but its variants were not: ${
              e instanceof ApiError ? e.message : "the option matrix could not be built"
            }`,
          });
        }
      }
    }

  };

  /** Before the photos, which can take minutes: a request cut short there has still imported these. */
  const record = async () => {
    try {
      await recordImport(session, input.importId, importTotals([...siteExists].flatMap(([id, ok]) => (ok ? [id] : [])), input.items, createdProducts, createdCategories, failed.length));
    } catch (e) {
      // The products are saved, and saying the import failed would have it run again.
      await noteUnexpected(e, req, { params });
      console.error("[import] could not write the change history", e);
    }
  };
  try {
    await save();
  } catch (e) {
    if (createdProducts.length + createdCategories.length > 0) await record();
    throw e;
  }
  await record();

  const copies = await copyPhotos(createdProducts.flatMap((p) => p.images), { orgId, deadline });
  const notCopied: PhotoNotCopied[] = [];
  let photosCopied = 0;
  for (const [i, product] of createdProducts.entries()) {
    const images = product.images.map((url) => {
      const copy = copies.get(url);
      if (!copy) return url;
      if (copy.ok) {
        photosCopied++;
        return copy.url;
      }
      notCopied.push({ tempId: tempIdOf.get(product.id)!, productId: product.id, productName: product.name, url, reason: copy.reason });
      return url;
    });
    if (images.every((url, n) => url === product.images[n])) continue;
    /** Only over the links just written: an edit made while the photos were copying wins. */
    const [updated] = await db
      .update(products)
      .set({ images })
      .where(and(eq(products.id, product.id), sql`${products.images} = ${JSON.stringify(product.images)}::jsonb`))
      .returning();
    if (updated) createdProducts[i] = updated;
  }

  return NextResponse.json(
    {
      createdProducts: await serializeProducts(createdProducts),
      createdCategories: await serializeCategories(createdCategories),
      failed,
      photos: { copied: photosCopied, notCopied },
      extraVariants,
      warnings: [extraVariantsWarning(extraVariants), photosNotCopiedWarning(notCopied)].filter((w) => w !== null),
    },
    { status: 201 },
  );
}, { permission: "catalog.write" });
