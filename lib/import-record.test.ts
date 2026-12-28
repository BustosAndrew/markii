import { expect, it } from "vitest";
import { addTotals, importDiff, importTotals } from "./import-record";

const shopify = { source: "shopify", sourceUrl: "https://tea.example/products/a" };

it("adds each batch of one import to the same line", () => {
  const first = importTotals([4], [shopify, shopify], [{ id: 1, siteId: 4 }, { id: 2, siteId: 4 }], [{ id: 9, siteId: 4 }], 0);
  const second = importTotals([4, 5], [shopify, { source: "csv", sourceUrl: null }], [{ id: 3, siteId: 5 }], [], 2);
  expect(importDiff(addTotals(first, second))).toEqual([
    { entity: "site", entityId: "4", path: "productsImported", before: null, after: 2 },
    { entity: "site", entityId: "4", path: "categoriesImported", before: null, after: 1 },
    { entity: "site", entityId: "5", path: "productsImported", before: null, after: 1 },
    { entity: "site", entityId: "4", path: "importedFrom", before: null, after: "shopify: tea.example, csv" },
    { entity: "site", entityId: "4", path: "importProblems", before: null, after: 2 },
  ]);
});

it("still says which store it was for when nothing was saved", () => {
  expect(importDiff(importTotals([4], [], [], [], 3))).toEqual([
    { entity: "site", entityId: "4", path: "productsImported", before: null, after: 0 },
    { entity: "site", entityId: "4", path: "importProblems", before: null, after: 3 },
  ]);
});
