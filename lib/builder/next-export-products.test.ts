import { Fragment, createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CategoryRoute from "@/packages/renderer/next-app/app/[lang]/c/[slug]/page";
import CollectionRoute from "@/packages/renderer/next-app/app/[lang]/collections/[handle]/page";
import Home from "@/packages/renderer/next-app/app/[lang]/page";
import SearchRoute from "@/packages/renderer/next-app/app/[lang]/search/page";
import { GET as sitemap } from "@/packages/renderer/next-app/app/[lang]/store-map.xml/route";
import { renderContext } from "@/packages/renderer/next-app/lib/page";
import { getStore } from "@/packages/renderer/next-app/lib/markii";

/**
 * An exported store loads the products a page shows and no others, and cuts a
 * long list into pages (D144). It read the whole catalogue for every page, a blog
 * post included, and its category page stopped at 48 with no way to the rest.
 */

const TOTAL = 100;
const product = (id: number) => ({ id, slug: `p${id}`, name: `P${id}`, priceMinor: 100, currency: "USD", categoryId: 7, images: [], suggestedProductIds: [] });
const store = {
  store: { name: "Leaf", slug: "leaf", url: "https://leaf.test", themeId: "studio", productCount: TOTAL, language: "en", defaultLanguage: "en", languages: [], rails: {} },
  categories: [
    { id: 7, parentId: null, name: "Teas", slug: "teas", description: null },
    { id: 8, parentId: 7, name: "Green", slug: "green", description: null },
  ],
  collections: [{ id: 1, handle: "all", title: "All", description: null, imageUrl: null, url: "https://leaf.test/collections/all" }],
  design: null,
  membersOnlyPages: [],
};

let asked: string[];

beforeEach(() => {
  asked = [];
  vi.stubEnv("MARKII_STORE_URL", "https://leaf.test");
  vi.stubEnv("SITE_URL", "https://shop.test");
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/api/store") return Response.json(store);
    asked.push(url.pathname + decodeURIComponent(url.search));
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    const items = Array.from({ length: Math.max(0, Math.min(limit, TOTAL - offset)) }, (_, i) => product(offset + i + 1));
    return Response.json({ total: TOTAL, products: items });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const at = (page?: string) => Promise.resolve(page === undefined ? {} : { page });
type Pager = ReactElement<{ path: string; at: { page: number; pages: number } }>;
const pagerOf = (page: ReactElement<{ after?: unknown }>) => {
  if (!isValidElement(page.props.after)) throw new Error("no page links");
  return (page.props.after as Pager).props;
};

describe("an exported store's product lists", () => {
  it("shows a category and its subcategories a page at a time", async () => {
    const page = await CategoryRoute({ params: Promise.resolve({ lang: "_", slug: "teas" }), searchParams: at("3") });
    expect(asked).toEqual(["/api/products?limit=48&offset=96&categoryIds=7,8"]);
    expect(pagerOf(page)).toMatchObject({ path: "/c/teas", at: { page: 3, pages: 3 } });
    expect(await page.props.extra?.productsOf?.({ categoryId: 7, limit: 48 })).toHaveLength(4);
  });

  it("shows a collection, and the default home page, the same way", async () => {
    const collection = await CollectionRoute({ params: Promise.resolve({ lang: "_", handle: "all" }), searchParams: at("2") });
    const home = await Home({ params: Promise.resolve({ lang: "_" }), searchParams: at() });
    expect(asked).toEqual(["/api/collections/all?limit=48&offset=48", "/api/products?limit=48&offset=0"]);
    expect(pagerOf(collection)).toMatchObject({ path: "/collections/all", at: { page: 2, pages: 3 } });
    expect(pagerOf(home)).toMatchObject({ path: "/", at: { page: 1, pages: 3 } });
  });

  it("answers 404 for a page past the last, or one that is no number", async () => {
    for (const bad of ["4", "0", "x"]) {
      const params = Promise.resolve({ lang: "_", slug: "teas" });
      await expect(CategoryRoute({ params, searchParams: at(bad) }), bad).rejects.toThrow(/404/);
    }
  });

  it("asks for no products until a block wants some, then only for those", async () => {
    const ctx = await renderContext((await getStore("_"))!, "_", "/blog");
    expect(ctx.values.store.productCount).toBe(TOTAL);
    expect(asked).toEqual([]);
    await ctx.productsOf({ slug: "tea", limit: 1 });
    await ctx.productsOf({ categoryId: 8, limit: 12 });
    expect(await ctx.productsOf({ ids: [], limit: 4 })).toEqual([]);
    expect(asked).toEqual(["/api/products?limit=1&offset=0&slug=tea", "/api/products?limit=12&offset=0&categoryIds=8"]);
  });
});

describe("an exported store's search and sitemap", () => {
  let paths: string[];
  beforeEach(() => {
    paths = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/api/store") return Response.json(store);
      paths.push(url.pathname + url.search);
      if (url.pathname === "/sitemap.xml") return new Response("<loc>https://leaf.test/sitemap.xml?part=1</loc>");
      return Response.json({ total: TOTAL, results: [{ ...product(1), membersOnly: false }] });
    });
  });
  const search = (q: Record<string, string>) => SearchRoute({ params: Promise.resolve({ lang: "_" }), searchParams: Promise.resolve(q) });

  it("shows how many match and links to the rest (D148)", async () => {
    const html = renderToStaticMarkup(createElement(Fragment, null, (await search({ q: "tea & cup", page: "2" })).props.children));
    expect(paths).toEqual(["/api/search?q=tea%20%26%20cup&limit=48&offset=48"]);
    expect(html).toContain("100 products");
    expect(html).toContain('href="https://shop.test/search?q=tea%20%26%20cup"');
    expect(html).toContain('href="https://shop.test/search?q=tea%20%26%20cup&amp;page=3"');
    await expect(search({ q: "tea", page: "4" })).rejects.toThrow(/404/);
    await expect(search({ q: "tea", page: "x" })).rejects.toThrow(/404/);
  });

  it("passes on which part of the sitemap was asked for (D149)", async () => {
    const res = await sitemap(new Request("https://shop.test/sitemap.xml?part=2"), { params: Promise.resolve({ lang: "_" }) });
    expect(paths).toEqual(["/sitemap.xml?part=2"]);
    expect(await res.text()).toBe("<loc>https://shop.test/sitemap.xml?part=1</loc>");
  });
});
