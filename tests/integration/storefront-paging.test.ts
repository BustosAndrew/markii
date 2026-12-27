import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A store with more products than fit on one page (D142): each listing shows 48 and
 * links to the rest, and every product is on exactly one page. A category used to
 * put them all on one page, and a collection stopped at 200 with nothing to say so.
 */
describe("long product lists", () => {
  const shopper = new Client();
  const cleanup = new Cleanup();
  let slug: string;
  let siteId: number;

  const page = async (path: string) => {
    const res = await fetch(`${BASE_URL}/_sites/${slug}${path}`, { headers: { "x-forwarded-for": shopper.address } });
    return { status: res.status, html: await res.text() };
  };
  /** The products a page lists, by their links. */
  const listed = (html: string) => [...new Set([...html.matchAll(/\/p\/(bulk-\d+)"/g)].map((m) => m[1]))];

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "paging");
    slug = store.slug;
    siteId = store.site.id;
    await sql`update products set enabled = false where site_id = ${siteId}`;
    const [cat] = await sql`insert into categories (site_id, name, slug, enabled) values (${siteId}, 'Bulk', 'bulk', true) returning id`;
    const [coll] = await sql`insert into collections (site_id, title, handle, type, published_at)
      values (${siteId}, 'Everything', 'everything', 'manual', now()) returning id`;
    await sql`insert into products (site_id, category_id, name, slug, price_cents, currency, stock, enabled)
      select ${siteId}, ${cat.id}, 'Bulk ' || n, 'bulk-' || n, 1000 + n, 'USD', 5, n <> 7 from generate_series(1, 101) n`;
    await sql`insert into collection_products (collection_id, product_id, position)
      select ${coll.id}, id, id from products where site_id = ${siteId} and slug like 'bulk-%'`;
  }, 60_000);
  afterAll(() => cleanup.run(), 60_000);

  it.each(["/", "/c/bulk", "/collections/everything"])("%s shows every product once, 48 at a time", async (path) => {
    const pages = await Promise.all([1, 2, 3].map((n) => page(n === 1 ? path : `${path}?page=${n}`)));
    expect(pages.map((p) => p.status)).toEqual([200, 200, 200]);
    const lists = pages.map((p) => listed(p.html));
    expect(lists.map((l) => l.length)).toEqual([48, 48, 4]);
    const all = lists.flat();
    expect(new Set(all).size).toBe(100);
    expect(all, "switched off").not.toContain("bulk-7");

    expect(pages[0].html).toContain("?page=2");
    expect(pages[0].html).toMatch(/sf-pager/);
    expect(pages[1].html).toContain("?page=3");
    expect(pages[2].html).not.toContain("?page=4");
  }, 60_000);

  it("answers 404 for a page that does not exist or is not a number", async () => {
    for (const bad of ["/c/bulk?page=4", "/c/bulk?page=0", "/collections/everything?page=x", "/?page=99"]) {
      expect((await page(bad)).status, bad).toBe(404);
    }
  }, 60_000);

  it("leaves a short list without page links", async () => {
    const [cat] = await sql`insert into categories (site_id, name, slug, enabled) values (${siteId}, 'Few', 'few', true) returning id`;
    await sql`update products set category_id = ${cat.id} where site_id = ${siteId} and slug in ('bulk-1', 'bulk-2')`;
    const few = await page("/c/few");
    expect(listed(few.html).sort()).toEqual(["bulk-1", "bulk-2"]);
    expect(few.html).not.toMatch(/<nav class="sf-pager/);
  });

  it("still names every product for agents and search engines", async () => {
    const [map, llms] = await Promise.all([page("/sitemap.xml"), page("/llms.txt")]);
    expect(map.html.match(/<loc>[^<]*\/p\/bulk-\d+<\/loc>/g)).toHaveLength(100);
    expect(new Set(llms.html.match(/\/p\/bulk-\d+/g)).size).toBe(100);
    expect(map.html).not.toContain("/p/bulk-7<");
  });

  it("gives a program the same products, a page at a time", async () => {
    const first = await shopper.get(`/_sites/${slug}/api/products?limit=60`);
    const second = await shopper.get(`/_sites/${slug}/api/products?limit=60&offset=60`);
    expect(first.json.total).toBe(100);
    const ids = [...first.json.products, ...second.json.products].map((p: any) => p.id);
    expect(ids).toHaveLength(100);
    expect(new Set(ids).size).toBe(100);
  });
});
