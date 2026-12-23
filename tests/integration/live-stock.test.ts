import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * Stock once a product has variants (`lib/commerce/live-stock.ts`).
 *
 * `products.stock` is a counter variant stock never moves, so everything that
 * read it — the dashboard's catalog, its "In stock" filter, automated
 * collection rules on `stock` — reported the number the product was created
 * with. The fixture makes that visible: every test product starts at 55–90 in
 * the counter, and giving one variants leaves its ledger at zero.
 */
describe("live stock on the dashboard and in collection rules", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  let siteId: number;
  let slug: string;
  let products: any[];
  let navyId: number;
  let locationId: number;
  const stamp = Date.now();

  const product = async (id: number) => (await merchant.get(`/api/products/${id}`)).json;
  const inStockIds = async () =>
    ((await merchant.get(`/api/products?siteId=${siteId}&inStock=true&limit=100`)).json.items as { id: number }[]).map((p) => p.id);

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "live-stock");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "live-stock", { orgId });
    siteId = store.site.id;
    slug = store.slug;
    products = store.products;

    const options = await merchant.invoke("catalog.setProductOptions", {
      productId: products[0].id,
      options: [{ name: "Color", position: 0, values: ["Navy", "Red"] }],
      defaultPriceMinor: 1400,
    });
    expect(options.status, JSON.stringify(options.json)).toBe(200);
    const vs = await sql`select id from variants where product_id = ${products[0].id} order by position, id`;
    for (const v of vs) cleanup.variantIds.push(v.id);
    navyId = vs[0].id;
    const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Live stock', true) returning id`;
    locationId = loc.id;
    cleanup.locationIds.push(locationId);
  });

  afterAll(async () => {
    await cleanup.run();
  });

  it("reports the ledger's stock for a product with variants, and the counter for one without", async () => {
    const withVariants = await product(products[0].id);
    expect(withVariants).toMatchObject({ stockTrackedBy: "variants", availableStock: 0, continueSelling: false });
    // The counter is still what a save writes, and still the fixture's number.
    expect(withVariants.stock).toBeGreaterThan(0);

    const plain = await product(products[1].id);
    expect(plain).toMatchObject({ stockTrackedBy: "product", availableStock: plain.stock, continueSelling: false });

    const ids = await inStockIds();
    expect(ids).not.toContain(products[0].id);
    expect(ids).toContain(products[1].id);
  });

  it("evaluates a stock rule against the ledger, so a sold-out product leaves the collection", async () => {
    const created = await merchant.invoke("catalog.createCollection", {
      siteId,
      title: "In Stock Now",
      handle: `in-stock-${stamp}`,
      type: "automated",
      rules: [{ field: "stock", op: "gt", value: "0" }],
      published: true,
    });
    expect(created.status, JSON.stringify(created.json)).toBe(200);
    const members = async () =>
      ((await merchant.get(`/api/collections/${created.json.result.id}`)).json.products.items as { id: number }[]).map((p) => p.id);

    expect(await members()).not.toContain(products[0].id);
    expect(await members()).toContain(products[1].id);
    expect((await shopper.getRaw(`/_sites/${slug}/collections/in-stock-${stamp}`)).text).not.toContain("Test Product One");

    // Stock arriving through the ledger brings it in with no edit to the product.
    await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
      values (${navyId}, ${locationId}, 3, 'test seed', 'system')`;
    expect(await members()).toContain(products[0].id);
    expect(await product(products[0].id)).toMatchObject({ availableStock: 3 });
    expect(await inStockIds()).toContain(products[0].id);
    expect((await shopper.getRaw(`/_sites/${slug}/collections/in-stock-${stamp}`)).text).toContain("Test Product One");

    await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
      values (${navyId}, ${locationId}, -3, 'test reset', 'system')`;
  });

  it("counts a product sold past zero as buyable, but not as stock", async () => {
    // The agent checkout checks the chosen variant's stock before its 402 challenge.
    const agentCheckout = () =>
      shopper.post(`/_sites/${slug}/api/checkout`, { productId: products[0].id, variantId: navyId, quantity: 1 });
    const refused = await agentCheckout();
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);
    expect(refused.json.error).toMatch(/insufficient stock/);

    await sql`update variants set inventory_policy = 'continue' where id = ${navyId}`;
    // Sold past zero, the agent is quoted rather than turned away — as a shopper's cart is.
    const quoted = await agentCheckout();
    expect(quoted.status, JSON.stringify(quoted.json)).toBe(402);
    expect(await product(products[0].id)).toMatchObject({ availableStock: 0, continueSelling: true });
    expect(await inStockIds()).toContain(products[0].id);
    const page = await shopper.getRaw(`/_sites/${slug}/p/${products[0].slug}`);
    expect(page.text).toContain("BackOrder");
    await sql`update variants set inventory_policy = 'deny' where id = ${navyId}`;
  });

  it("sets tax on a product without variants, and hands it to the variants once there are any", async () => {
    const id = products[2].id;
    expect(await product(id)).toMatchObject({ taxable: true });
    const off = await merchant.patch(`/api/products/${id}`, { taxable: false });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(await product(id)).toMatchObject({ taxable: false });

    const copy = await merchant.post(`/api/products/${id}/duplicate`, {});
    expect(copy.status, JSON.stringify(copy.json)).toBe(201);
    expect(copy.json.taxable).toBe(false);

    // Gaining options must not start taxing it.
    const options = await merchant.invoke("catalog.setProductOptions", {
      productId: id,
      options: [{ name: "Size", position: 0, values: ["S", "L"] }],
    });
    expect(options.status, JSON.stringify(options.json)).toBe(200);
    const rows = await sql`select taxable from variants where product_id = ${id}`;
    expect(rows.map((r) => r.taxable)).toEqual([false, false]);

    // From here the product's own flag taxes nothing, so changing it is refused.
    const changed = await merchant.patch(`/api/products/${id}`, { taxable: true });
    expect(changed.status, JSON.stringify(changed.json)).toBe(409);
    expect(JSON.stringify(changed.json)).toContain("each of this product's variants");
    const same = await merchant.patch(`/api/products/${id}`, { taxable: false, name: "Renamed" });
    expect(same.status, JSON.stringify(same.json)).toBe(200);
  });

  it("refuses a change to the counter once variants own the stock, and lets an unchanged one through", async () => {
    const current = await product(products[0].id);
    const changed = await merchant.patch(`/api/products/${products[0].id}`, { stock: current.stock + 5 });
    expect(changed.status, JSON.stringify(changed.json)).toBe(409);
    expect(JSON.stringify(changed.json)).toContain("tracked per variant");

    // A form saving every field sends the counter back as it was.
    const same = await merchant.patch(`/api/products/${products[0].id}`, { stock: current.stock, name: current.name });
    expect(same.status, JSON.stringify(same.json)).toBe(200);

    // A product with no variants still takes a stock edit.
    const plain = await merchant.patch(`/api/products/${products[1].id}`, { stock: 12 });
    expect(plain.status, JSON.stringify(plain.json)).toBe(200);
    expect(await product(products[1].id)).toMatchObject({ stock: 12, availableStock: 12 });
  });
});
