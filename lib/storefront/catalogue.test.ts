import { describe, expect, it } from "vitest";
import { productsFrom, type RenderProduct } from "@markii/renderer/catalog";
import { collectionListSize, pageAsked, pageOf } from "@markii/renderer/paging";
import type { PageNode } from "@markii/renderer/types";

describe("which page of a listing was asked for (D142)", () => {
  it("is the first when none is named", () => {
    expect(pageAsked(undefined)).toBe(1);
    expect(pageAsked("")).toBe(1);
  });
  it("is a whole number, or no page at all", () => {
    expect(pageAsked("2")).toBe(2);
    expect(pageAsked(["3", "4"])).toBe(3);
    for (const bad of ["0", "-1", "1.5", "02", "2x", "1e3", "99999999"]) expect(pageAsked(bad), bad).toBeNull();
  });
});

describe("where a page of a listing starts", () => {
  it("counts a part-full last page, and gives an empty list one page", () => {
    expect(pageOf(100, 3, 48)).toEqual({ total: 100, page: 3, pages: 3, offset: 96 });
    expect(pageOf(96, 2, 48).pages).toBe(2);
    expect(pageOf(0, 1, 48)).toMatchObject({ pages: 1, offset: 0 });
  });
});

describe("how many products a collection design draws", () => {
  const node = (type: string, props: Record<string, unknown>, children?: PageNode[]): PageNode => ({ id: "n_1", type, props, children });

  it("is its largest listing of that collection, wherever it sits", () => {
    const tree = node("root", {}, [
      node("section", {}, [node("productGrid", { source: "current", limit: 8 })]),
      node("repeater", { source: "collection.products", limit: 24 }),
      node("productGrid", { source: "all", limit: 60 }),
    ]);
    expect(collectionListSize(tree)).toBe(24);
  });

  it("is none when the design lists other products only", () => {
    expect(collectionListSize(node("root", {}, [node("productGrid", { source: "all", limit: 60 })]))).toBe(0);
  });
});

describe("the renderer's product lookup over a list", () => {
  const p = (id: number, over: Partial<RenderProduct> = {}) =>
    ({ id, slug: `p${id}`, name: `P${id}`, enabled: true, categoryId: null, ...over }) as RenderProduct;
  const of = productsFrom([p(1, { categoryId: 7 }), p(2), p(3, { enabled: false, categoryId: 7 }), p(4, { categoryId: 7 })]);
  const idsOf = async (which: Parameters<typeof of>[0]) => (await of(which)).map((x) => x.id);

  it("applies every filter, leaves out what is switched off, and stops at the limit", async () => {
    expect(await idsOf({ limit: 10 })).toEqual([1, 2, 4]);
    expect(await idsOf({ limit: 1 })).toEqual([1]);
    expect(await idsOf({ categoryId: 7, limit: 10 })).toEqual([1, 4]);
    expect(await idsOf({ ids: [3, 4], limit: 10 })).toEqual([4]);
    expect(await idsOf({ ids: [], limit: 10 })).toEqual([]);
    expect(await idsOf({ slug: "p2", limit: 1 })).toEqual([2]);
  });
});
