import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A product's variants are the ones still offered (D105). A query that forgets it
 * puts a removed size back on sale, on that one surface, without failing anything.
 */

/** Files that read a product's variants whatever their state, and why that is right. */
const ALL_OF_THEM: Record<string, string> = {
  "lib/actions/definitions/delivery.ts": "keys and files can be set up for a removed option a past order is still owed",
  "lib/actions/definitions/inventory.ts": "a removed option's stock can still be corrected or undone",
  "lib/ops-agents/proposals.ts": "an earlier card keeps its currency after its option is removed",
  "lib/commerce/queries.ts": "the editor lists the removed ones, apart from the rest",
};

/** Reads variants by the product they belong to, in Drizzle or in SQL. */
const BY_PRODUCT = /variants\.productId|\bv\.product_id\b/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name).replaceAll("\\", "/");
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe("a removed option", () => {
  const readers = ["lib", "app"].flatMap(sources).filter((path) => BY_PRODUCT.test(readFileSync(path, "utf8")));

  it("is filtered out wherever a product's variants are read", () => {
    const missing = readers.filter(
      (path) => !(path in ALL_OF_THEM) && !/commerce\/offered"|archived_at is null/.test(readFileSync(path, "utf8").replace('"./offered"', '"commerce/offered"')),
    );
    expect(missing, "filter on `offered` (lib/commerce/offered.ts), or say here why not").toEqual([]);
  });

  it("has no exception for a file that no longer needs one", () => {
    expect(Object.keys(ALL_OF_THEM).filter((path) => !readers.includes(path))).toEqual([]);
  });
});
