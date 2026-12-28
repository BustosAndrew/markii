import { apiFetch, apiPost } from "./client";
import { ApiClientError, type Category, type Product } from "./types";
import { extraVariantsWarning, photosNotCopiedWarning, type PhotoNotCopied } from "../import-warnings";

export type ImportedVariant = {
  title: string;
  /** Option name → value, matching the item's `options`. */
  optionValues: Record<string, string>;
  priceCents: number;
  compareAtCents: number | null;
  sku: string | null;
  /** Only a real barcode number; anything else is left out and warned about. 2026-12-28. */
  barcode?: string;
  /** Units on hand. Absent when the source published none. */
  stock?: number;
  requiresShipping?: boolean;
  weightGrams?: number;
};

/**
 * A staged product (§5). **Send it back to `commitImport` unchanged** apart
 * from fields the merchant edited — `options`/`variants` only reach the
 * database through the commit route, and re-creating products by hand with
 * `createProduct` loses currency, SKU and every variant.
 */
export type ImportedItem = {
  tempId: string;
  name: string;
  slug?: string;
  /** The currency's own minor units (D50). Any three-letter ISO code may appear. */
  priceCents: number;
  currency?: string;
  sku?: string | null;
  /** Who makes it, its barcode number and its condition, when the source says. 2026-12-28. */
  brand?: string;
  gtin?: string;
  condition?: "new" | "refurbished" | "used";
  /** What it cost before a sale. Only for an item without variants, and only above its price. */
  compareAtCents?: number;
  stock?: number;
  /** False → the source published no count and `stock` is a placeholder 0. Show it. */
  stockKnown?: boolean;
  /** Plain text — the server converts source HTML. */
  description?: string | null;
  images?: string[];
  categoryName?: string | null;
  options?: { name: string; values: string[] }[];
  variants?: ImportedVariant[];
  /** Whether it is delivered and its weight, when the source says (Shopify). 2026-12-25. */
  requiresShipping?: boolean;
  weightGrams?: number;
  /** Provenance — pass through untouched. Stored on the product as `importSource` etc. */
  source?: "csv" | "shopify" | "woocommerce" | "scrape";
  sourceId?: string | null;
  sourceUrl?: string | null;
};

export type ImportWarning = {
  code:
    | "STOCK_UNKNOWN"
    | "TRUNCATED"
    | "VARIANTS_NOT_IMPORTED"
    | "IMAGES_TRUNCATED"
    | "CURRENCY_ASSUMED"
    | "BARCODES_SKIPPED"
    | "EXTRA_VARIANTS"
    | "PHOTOS_NOT_COPIED";
  /** Merchant-facing copy. Render verbatim. */
  message: string;
  tempIds?: string[];
};

export type ImportedCategory = {
  tempId: string;
  name: string;
};

export type ImportFailure = { row?: number; url?: string; name?: string; reason: string };

export type ImportParseResult = {
  source: string;
  imported: ImportedItem[];
  categories: ImportedCategory[];
  /** What could not be staged — a row number for CSV, a product name for a store. */
  failed: ImportFailure[];
  /** The import worked, but the merchant should know these before committing. */
  warnings: ImportWarning[];
};

export type ImportAllocation = {
  tempId: string;
  siteId: number;
  categoryTempId?: string;
  /** An existing category on `siteId` — e.g. one the wizard just created. */
  categoryId?: number;
  parentCategoryId?: number;
};

export type ImportCommitResult = {
  createdProducts: Product[];
  createdCategories: Category[];
  /** Includes "the product was created, but its variants were not" — not only skips. */
  failed: { tempId: string; reason: string }[];
  /** Photos now in Markii's storage, and the ones still loading from where they came from. */
  photos: { copied: number; notCopied: PhotoNotCopied[] };
  /** Per item, how many option combinations the source never sold. */
  extraVariants: { tempId: string; count: number }[];
  /** `EXTRA_VARIANTS` and `PHOTOS_NOT_COPIED`, in words, from the two fields above. */
  warnings: ImportWarning[];
};

export function importFromUrl(url: string, init?: RequestInit) {
  return apiPost<ImportParseResult>("/api/import", { url }, init);
}

export async function importFromCsv(file: File, init?: RequestInit) {
  const form = new FormData();
  form.append("file", file);
  return apiFetch<ImportParseResult>("/api/import", {
    ...init,
    method: "POST",
    body: form,
  });
}

export type ImportCommitBody = {
  items: ImportedItem[];
  categories: ImportedCategory[];
  allocations: ImportAllocation[];
};

/** What one request carries: few enough photos to copy well inside its time limit. */
const BATCH_PRODUCTS = 20;
const BATCH_PHOTOS = 60;

export function importBatches(items: ImportedItem[]): ImportedItem[][] {
  const batches: ImportedItem[][] = [];
  let photos = 0;
  for (const item of items) {
    const n = item.images?.length ?? 0;
    const last = batches.at(-1);
    if (last && last.length < BATCH_PRODUCTS && photos + n <= BATCH_PHOTOS) {
      last.push(item);
      photos += n;
    } else {
      batches.push([item]);
      photos = n;
    }
  }
  return batches;
}

/**
 * Commits an import, **a batch at a time**: the server copies every photo before
 * it answers, so a whole catalog in one request would run past its time limit.
 * Resolves to one result, as if it had been one request.
 *
 * Only a failure of the first batch throws. After that some products exist, so
 * the rest are listed in `failed`, and running the import again skips what is
 * already in.
 */
export async function commitImport(
  body: ImportCommitBody,
  opts: { onProgress?: (done: number, total: number) => void } = {},
): Promise<ImportCommitResult> {
  const itemIds = new Set(body.items.map((i) => i.tempId));
  const categoryAllocations = body.allocations.filter((a) => !itemIds.has(a.tempId));
  const batches = importBatches(body.items);
  if (batches.length === 0) batches.push([]);

  const all: ImportCommitResult = {
    createdProducts: [],
    createdCategories: [],
    failed: [],
    photos: { copied: 0, notCopied: [] },
    extraVariants: [],
    warnings: [],
  };
  // One line in the change history, however many batches it takes (D156).
  const importId = crypto.randomUUID();
  let done = 0;
  for (const [i, items] of batches.entries()) {
    const ids = new Set(items.map((item) => item.tempId));
    try {
      const part = await apiPost<ImportCommitResult>("/api/import/commit", {
        importId,
        items,
        // Every time: an item may name a category no earlier batch created on its site.
        categories: body.categories,
        allocations: [...(i === 0 ? categoryAllocations : []), ...body.allocations.filter((a) => ids.has(a.tempId))],
      });
      all.createdProducts.push(...part.createdProducts);
      all.createdCategories.push(...part.createdCategories);
      all.failed.push(...part.failed);
      all.photos.copied += part.photos.copied;
      all.photos.notCopied.push(...part.photos.notCopied);
      all.extraVariants.push(...part.extraVariants);
    } catch (err) {
      if (i === 0) throw err;
      const why = err instanceof ApiClientError ? err.message : "the connection was lost.";
      all.failed.push(
        ...batches.slice(i).flat().map((item) => ({
          tempId: item.tempId,
          reason: `${item.name} may not have been imported: ${why} Run the import again; anything already here is skipped.`,
        })),
      );
      break;
    }
    done += items.length;
    opts.onProgress?.(done, body.items.length);
  }
  all.warnings = [extraVariantsWarning(all.extraVariants), photosNotCopiedWarning(all.photos.notCopied)].filter((w) => w !== null);
  return all;
}
