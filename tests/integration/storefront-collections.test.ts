import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * Collections on the storefront (§18.2, §23 `/collections/{handle}`).
 *
 * The merchant side has been live since July; what had never existed was the
 * page a published collection shows up on. So the assertions are about the
 * publish switch and the enabled filter reaching a shopper and an agent: a
 * draft collection is as absent as one that never existed, a disabled product
 * cannot come back through a collection, an automated collection is its rules
 * evaluated now, and `llms.txt` and the sitemap list what the pages serve.
 */
describe("storefront collections", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  let orgId: string;
  let slug: string;
  let siteId: number;
  let products: any[];
  const stamp = Date.now();

  const page = (p: string) => shopper.getRaw(`/_sites/${slug}${p}`);

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "collections");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "collections", { orgId });
    slug = store.slug;
    siteId = store.site.id;
    products = store.products;
  });

  afterAll(async () => {
    await cleanup.run();
  });

  it("lists nothing, links nothing, and 404s a handle while no collection is published", async () => {
    const draft = await merchant.invoke("catalog.createCollection", {
      siteId,
      title: "Draft Picks",
      handle: `draft-${stamp}`,
      published: false,
    });
    expect(draft.status).toBe(200);

    const index = await page("/collections");
    expect(index.status).toBe(200);
    expect(index.text).not.toContain("Draft Picks");
    expect((await page(`/collections/draft-${stamp}`)).status).toBe(404);

    const home = await page("/");
    expect(home.text).not.toMatch(/>Collections</);
    const llms = await page("/llms.txt");
    expect(llms.text).not.toContain("## Collections");
  });

  it("renders a published manual collection in its own order, minus disabled products", async () => {
    const created = await merchant.invoke("catalog.createCollection", {
      siteId,
      title: "Staff Picks",
      handle: `staff-picks-${stamp}`,
      description: "<p>What we <strong>reach for</strong>.</p>",
      published: true,
    });
    expect(created.status).toBe(200);
    const collectionId = created.json.result.id;
    await merchant.invoke("catalog.setCollectionProducts", {
      collectionId,
      productIds: [products[2].id, products[0].id, products[1].id],
    });
    await sql`update products set enabled = false where id = ${products[1].id}`;

    const res = await page(`/collections/staff-picks-${stamp}`).finally(
      () => sql`update products set enabled = true where id = ${products[1].id}`,
    );
    expect(res.status).toBe(200);
    expect(res.text).toContain("Staff Picks");
    // Tags stripped for the page and the docs; the stripper leaves a space where a tag was.
    expect(res.text).toMatch(/What we reach for ?\./);
    expect(res.text).not.toContain("<strong>reach for</strong>");
    expect(res.text).toContain("Test Product Three");
    expect(res.text).toContain("Test Product One");
    expect(res.text).not.toContain("Test Product Two");
    // Manual order, not catalogue order.
    expect(res.text.indexOf("Test Product Three")).toBeLessThan(res.text.indexOf("Test Product One"));

    // The set is readable without visiting each card.
    const ld = res.text.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
    expect(ld).toBeTruthy();
    const json = JSON.parse(ld![1]);
    expect(json["@type"]).toBe("CollectionPage");
    expect(json.mainEntity.numberOfItems).toBe(2);
    expect(json.mainEntity.itemListElement[0].url).toContain("/p/test-product-three");
  });

  it("evaluates an automated collection's rules at read time", async () => {
    const created = await merchant.invoke("catalog.createCollection", {
      siteId,
      title: "Under Twenty",
      handle: `under-twenty-${stamp}`,
      type: "automated",
      rules: [{ field: "price", op: "lt", value: "2000" }],
      published: true,
    });
    expect(created.status, JSON.stringify(created.json)).toBe(200);

    const before = await page(`/collections/under-twenty-${stamp}`);
    expect(before.text).toContain("Test Product One"); // 1400
    expect(before.text).toContain("Test Product Two"); // 1900
    expect(before.text).not.toContain("Test Product Three"); // 3800

    // A price change moves membership with no republish — rules are not materialised.
    await sql`update products set price_cents = 2500 where id = ${products[1].id}`;
    const after = await page(`/collections/under-twenty-${stamp}`);
    expect(after.text).not.toContain("Test Product Two");
    await sql`update products set price_cents = 1900 where id = ${products[1].id}`;
  });

  it("lists published collections on the index, the header, llms.txt and the sitemap", async () => {
    const index = await page("/collections");
    expect(index.text).toContain("Staff Picks");
    expect(index.text).toContain("Under Twenty");
    expect(index.text).not.toContain("Draft Picks");

    const home = await page("/");
    expect(home.text).toMatch(/href="[^"]*\/collections">Collections</);

    const llms = await page("/llms.txt");
    expect(llms.text).toContain("## Collections");
    expect(llms.text).toContain(`/collections/staff-picks-${stamp}): What we reach for`);
    expect(llms.text).not.toContain(`draft-${stamp}`);

    await sql`update sites set indexed = true where id = ${siteId}`;
    const sitemap = await page("/sitemap.xml");
    expect(sitemap.text).toContain(`/collections/under-twenty-${stamp}</loc>`);
    expect(sitemap.text).not.toContain(`draft-${stamp}`);
  });

  it("sorts by what sold: refunds off, add-ons in, unpaid and test orders out (D111)", async () => {
    const [one, two, three] = products;
    const order = async (
      line: { id: number; quantity: number; refunded?: number; addOns?: { productId: number }[] },
      { status = "success", provider = "stripe" } = {},
    ) => {
      const [row] = await sql`insert into orders (site_id, amount_cents, currency, status, provider)
        values (${siteId}, 1000, 'USD', ${status}, ${provider}) returning id`;
      await sql`insert into order_lines (order_id, product_id, title, quantity, quantity_refunded, unit_price_minor, subtotal_minor, total_minor, add_ons)
        values (${row.id}, ${line.id}, 'x', ${line.quantity}, ${line.refunded ?? 0}, 1000, 1000, 1000, ${sql.json(line.addOns ?? [])})`;
      cleanup.orderIds.push(row.id);
    };
    const make = async (handle: string, more: object) => {
      const res = await merchant.invoke("catalog.createCollection", {
        siteId, title: handle, handle: `${handle}-${stamp}`, sortOrder: "best_selling", published: true, ...more,
      });
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      return res.json.result.id as number;
    };
    const shown = async (handle: string) => {
      const { text } = await page(`/collections/${handle}-${stamp}`);
      return ["One", "Two", "Three"]
        .map((n) => ({ n, at: text.indexOf(`Test Product ${n}`) }))
        .filter((p) => p.at >= 0)
        .sort((a, b) => a.at - b.at)
        .map((p) => p.n);
    };
    await make("rules-best", { type: "automated", rules: [{ field: "price", op: "gt", value: "0" }] });
    const picked = await make("picked-best", {});
    await merchant.invoke("catalog.setCollectionProducts", { collectionId: picked, productIds: [three.id, one.id, two.id] });

    // Two sells 3. Three sells 5 and has 3 back. One sells 1, and 3 more as an add-on of Two.
    await order({ id: two.id, quantity: 3, addOns: [{ productId: one.id }] });
    await order({ id: three.id, quantity: 5, refunded: 3 });
    await order({ id: one.id, quantity: 1 });
    // None of these were sold.
    await order({ id: three.id, quantity: 50 }, { status: "pending" });
    await order({ id: three.id, quantity: 50 }, { provider: "x402" });
    await order({ id: three.id, quantity: 50 }, { status: "cancel", provider: "free" });
    expect(await shown("rules-best")).toEqual(["One", "Two", "Three"]);
    expect(await shown("picked-best")).toEqual(["One", "Two", "Three"]);

    await merchant.invoke("catalog.updateCollection", { collectionId: picked, sortOrder: "price_desc" });
    expect(await shown("picked-best")).toEqual(["Three", "Two", "One"]);
    await merchant.invoke("catalog.updateCollection", { collectionId: picked, sortOrder: "manual" });
    expect(await shown("picked-best")).toEqual(["Three", "One", "Two"]);
  });

  it("unpublishing takes the page down at once", async () => {
    const [row] = await sql`select id from collections where site_id = ${siteId} and handle = ${`staff-picks-${stamp}`}`;
    const res = await merchant.invoke("catalog.updateCollection", { collectionId: row.id, published: false });
    expect(res.status).toBe(200);
    expect((await page(`/collections/staff-picks-${stamp}`)).status).toBe(404);
    expect((await page("/llms.txt")).text).not.toContain("Staff Picks");
  });

  it("is 404 on a paused store like every other storefront page", async () => {
    await sql`update sites set status = 'paused' where id = ${siteId}`;
    try {
      expect((await page(`/collections/under-twenty-${stamp}`)).status).toBe(404);
      expect((await page("/collections")).status).toBe(404);
    } finally {
      await sql`update sites set status = 'live' where id = ${siteId}`;
    }
  });
});
