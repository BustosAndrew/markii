import { freeSlug, slugify } from "./slug";

/**
 * Addresses inside the create-a-website draft, before anything is saved (D125).
 * Products there point at their category by its address, so two different
 * categories must never share one: "衣類" and "雑貨" both come to "category".
 */

type Named = { name: string; slug?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const slugsOf = (list: Named[]) => new Set(list.map((x) => x.slug ?? ""));

/** `existing` with a category for each name, keeping one it already has. */
export function withCategories<T extends Named>(existing: T[], names: string[]): (T | Named)[] {
  const out: (T | Named)[] = [...existing];
  for (const name of names) {
    if (out.some((c) => same(c.name, name))) continue;
    out.push({ name, slug: freeSlug(slugify(name, "category"), slugsOf(out)) });
  }
  return out;
}

export function categorySlugOf(categories: Named[], name: string): string | undefined {
  return categories.find((c) => same(c.name, name))?.slug;
}

/**
 * `existing` with the imported products. One whose address another has is
 * numbered, unless it has the same name too: that is the same product twice,
 * which the import refuses and reports.
 */
export function withImported<T extends Named>(existing: T[], imported: T[]): T[] {
  const out = [...existing];
  for (const item of imported) {
    const base = item.slug || slugify(item.name, "product");
    const twice = out.some((p) => p.slug === base && same(p.name, item.name));
    out.push({ ...item, slug: twice ? base : freeSlug(base, slugsOf(out)) });
  }
  return out;
}

export function newProductSlug(existing: Named[], name: string): string {
  return freeSlug(slugify(name, "product"), slugsOf(existing));
}
