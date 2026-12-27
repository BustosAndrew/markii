import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackCart } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * What a store may point at, charge and be called (D124, D125, D126, D128): only its
 * own products, only in the item's currency, and at an address of its own
 * whatever script the name is in.
 */
describe("catalogue rules", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  const stamp = Date.now();
  let siteId: number;
  let slug: string;
  let products: any[];
  let foreign: any;

  const product = (body: object) => merchant.post("/api/products", { siteId, priceCents: 500, ...body });
  /** A store page asked for by hostname, which `fetch` does not let a caller set. */
  const statusAt = (host: string, path: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const url = new URL(path, BASE_URL);
      const req = request(url, { headers: { host } }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d)).on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.on("error", reject).end();
    });

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "catalogue-rules");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "catalogue-rules", { orgId });
    siteId = store.site.id;
    slug = store.slug;
    products = store.products;
    foreign = (await createTestStore(cleanup, "catalogue-rules-other")).products[0];
    await sql`update products set enabled = false, name = 'Unannounced thing' where id = ${foreign.id}`;
  }, 120_000);

  afterAll(() => cleanup.run());

  it("refuses another merchant's product as a suggestion or an add-on, and never shows one", async () => {
    for (const body of [{ suggestedProductIds: [foreign.id] }, { addOns: [{ productId: foreign.id, mandatory: false }] }]) {
      expect((await merchant.patch(`/api/products/${products[0].id}`, body)).status).toBe(400);
      const made = await product({ name: `Leaky ${stamp}`, ...body });
      expect(made.status, JSON.stringify(made.json)).toBe(400);
      // The same words for one that does not exist, or the answer would say which ids are somebody's.
      expect(made.json.error.message).toBe(`Not a product in this store: ${foreign.id}.`);
    }

    // As one saved before this was checked.
    await sql`update products set suggested_product_ids = ${sql.json([foreign.id, products[1].id])},
      add_ons = ${sql.json([{ productId: foreign.id, mandatory: false }])} where id = ${products[0].id}`;
    const read = await merchant.get(`/api/products/${products[0].id}`);
    expect(JSON.stringify(read.json)).not.toContain("Unannounced thing");
    expect(read.json.suggestedProducts.map((p: any) => p.id)).toEqual([products[1].id]);
    expect(read.json.addOns[0].product).toBeNull();

    // A form sends back what is there: saving must still work.
    const saved = await merchant.patch(`/api/products/${products[0].id}`, { name: "Saved", addOns: [{ productId: foreign.id, mandatory: false }] });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    await sql`update products set suggested_product_ids = '[]', add_ons = '[]' where id = ${products[0].id}`;
  }, 60_000);

  it("leaves behind what a product was sold with when it moves store", async () => {
    const other = await createTestStore(cleanup, "catalogue-rules-second", { orgId: (await merchant.get("/api/me")).json.org.id });
    const made = await product({ name: `Mover ${stamp}`, currency: "USD", suggestedProductIds: [products[1].id], addOns: [{ productId: products[1].id, mandatory: false }] });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const moved = await merchant.patch(`/api/products/${made.json.id}`, { siteId: other.site.id });
    expect(moved.status, JSON.stringify(moved.json)).toBe(200);
    expect(moved.json).toMatchObject({ siteId: other.site.id, suggestedProductIds: [], addOns: [] });
  }, 60_000);

  it("never charges an add-on in the item's currency when it is priced in another", async () => {
    const yen = await product({ name: `Yen gift ${stamp}`, priceCents: 1500, currency: "jpy", stock: 9 });
    expect(yen.json.currency).toBe("JPY");
    const mug = products[1];
    const patch = (id: number, body: object) => merchant.patch(`/api/products/${id}`, body);
    const list = (mandatory: boolean) => [{ productId: yen.json.id, mandatory }];
    const why = "a payment is in one currency, and Markii does not convert prices";
    for (const mandatory of [true, false]) {
      const refusal = await patch(mug.id, { addOns: list(mandatory) });
      expect(refusal.status).toBe(400);
      expect(refusal.json.error.message).toContain(`"Yen gift ${stamp}" (JPY)`);
      expect(refusal.json.error.message).toContain(why);
    }

    // Listed while both were in yen, neither can leave it.
    const pair = await product({ name: `Yen mug ${stamp}`, currency: "JPY", addOns: list(true) });
    expect(pair.status, JSON.stringify(pair.json)).toBe(201);
    const own = await patch(pair.json.id, { currency: "USD" });
    expect([own.status, own.json.error.message]).toEqual([400, expect.stringContaining(why)]);
    const theirs = await patch(yen.json.id, { currency: "USD" });
    expect([theirs.status, theirs.json.error.message]).toEqual([409, expect.stringContaining(`"Yen mug ${stamp}" (JPY)`)]);
    expect((await patch(pair.json.id, { currency: "USD", addOns: [] })).status).toBe(200);

    // A pair from before this was checked: the sale stops, and says why.
    const at = (path: string) => `/_sites/${slug}${path}`;
    await sql`update products set add_ons = ${sql.json(list(true))} where id = ${mug.id}`;
    expect((await patch(mug.id, { name: mug.name, addOns: list(true) })).status).toBe(400);
    expect((await patch(mug.id, { stock: 30 })).status).toBe(200);
    const read = await shopper.get(at(`/api/products/${mug.slug}`));
    expect(read.json).toMatchObject({ blockedBy: "add_on_currency", inStock: false, requiredAddOns: [] });
    const page = await shopper.getRaw(at(`/p/${mug.slug}`));
    expect(page.text).toContain("an item sold with it is priced in another currency");
    expect(page.text).toContain("https://schema.org/OutOfStock");
    expect(page.text).not.toContain("https://schema.org/InStock");

    const blocked = expect.objectContaining({ code: "unavailable", cause: "add_on_currency", addOnId: yen.json.id });
    const cart = await shopper.post(at("/api/cart"), { productId: mug.id, quantity: 1 });
    await trackCart(cleanup, cart.json.token);
    expect(cart.json.issues).toEqual([blocked]);
    expect(cart.json.lines[0].addOns).toEqual([]);
    const pay = await shopper.post(at("/api/checkout/session"), { cartToken: cart.json.token, rail: "x402" });
    expect(pay.status).toBe(409);

    // An optional one is not offered, and stops nothing until somebody has chosen it.
    await sql`update products set add_ons = ${sql.json(list(false))} where id = ${mug.id}`;
    expect((await shopper.get(at(`/api/products/${mug.slug}`))).json).toMatchObject({ blockedBy: null, inStock: true, optionalAddOns: [] });
    expect((await shopper.get(at(`/api/cart/${cart.json.token}`))).json.issues).toEqual([]);
    await sql`update cart_lines set add_on_ids = ${sql.json([yen.json.id])} where cart_id = (select id from carts where token = ${cart.json.token})`;
    expect((await shopper.get(at(`/api/cart/${cart.json.token}`))).json.issues).toEqual([blocked]);
    await sql`update products set add_ons = '[]' where id = ${mug.id}`;
  }, 60_000);

  it("stops a cart whose item is now priced in another currency", async () => {
    const buyer = new Client();
    const cart = await buyer.post(`/_sites/${slug}/api/cart`, { productId: products[2].id, quantity: 1 });
    await trackCart(cleanup, cart.json.token);
    await sql`update products set currency = 'JPY' where id = ${products[2].id}`;
    const now = await buyer.get(`/_sites/${slug}/api/cart/${cart.json.token}`);
    expect(now.json.lines[0].issues, JSON.stringify(now.json)).toEqual([expect.objectContaining({ code: "unavailable", cause: "currency_changed" })]);
    expect(now.json.subtotalMinor).toBe(0);
    const session = await buyer.post(`/_sites/${slug}/api/checkout/session`, { cartToken: cart.json.token, rail: "x402" });
    expect(session.status).toBe(409);
    await sql`update products set currency = 'USD' where id = ${products[2].id}`;
  }, 60_000);

  /** Stripe takes no fraction of a króna, so one is refused when saved and never worked out at checkout (D136). */
  it("saves and prices only whole amounts in a currency with no fractions", async () => {
    const site = await merchant.post("/api/sites", { name: `Krona ${stamp}`, slug: `krona-${stamp}` });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    const id = site.json.id;
    cleanup.siteIds.push(id);
    const bad = await merchant.post("/api/products", { siteId: id, name: "Half", priceCents: 150_050, currency: "ISK" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).toContain("have to be whole");
    const made = await merchant.post("/api/products", { siteId: id, name: "Lopapeysa", priceCents: 333_300, currency: "ISK", requiresShipping: false, trackStock: false });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect((await merchant.patch(`/api/products/${made.json.id}`, { priceCents: 333_350 })).status).toBe(400);
    const fraction = await product({ name: `Cents ${stamp}`, priceCents: 1_999 });
    expect((await merchant.patch(`/api/products/${fraction.json.id}`, { currency: "ISK" })).status).toBe(400);

    const off = { siteId: id, title: "Off", combinesWithOrder: true };
    expect((await merchant.invoke("discounts.create", { ...off, type: "fixed", valueMinor: 1_050 })).status).toBe(400);
    expect((await merchant.invoke("discounts.create", { ...off, type: "percentage", percentageBps: 1_500 })).status).toBe(200);
    await sql`update sites set status = 'live' where id = ${id}`;
    const buyer = new Client();
    const cart = await buyer.post(`/_sites/krona-${stamp}/api/cart`, { productId: made.json.id, quantity: 1 });
    await trackCart(cleanup, cart.json.token);
    // 15% of 3,333 is 499.95.
    expect(cart.json, JSON.stringify(cart.json)).toMatchObject({ currency: "ISK", subtotalMinor: 333_300, totalMinor: 283_300 });
  }, 60_000);

  it("takes a dinar's two decimals, a tax rate's three, and no order too large to store (D137)", async () => {
    const site = await merchant.post("/api/sites", { name: `Dinar ${stamp}`, slug: `dinar-${stamp}` });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    const id = site.json.id;
    cleanup.siteIds.push(id);
    const base = { siteId: id, currency: "KWD", requiresShipping: false, trackStock: false };
    const bad = await merchant.post("/api/products", { ...base, name: "Three", priceCents: 5_125 });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).toContain("two decimals");
    expect((await merchant.post("/api/products", { ...base, name: "Huge", priceCents: 2_147_483_650 })).status).toBe(400);
    const made = await merchant.post("/api/products", { ...base, name: "Oud", priceCents: 100_000_000 });
    expect(made.status, JSON.stringify(made.json)).toBe(201);

    // The rate is kept as typed, and the worked-out tax ends in a zero, as Stripe asks of a dinar.
    const rate = (rateBps: number) =>
      merchant.invoke("tax.updateSettings", { siteId: id, provider: "manual", pricesIncludeTax: false, manualRates: [{ country: "US", province: "NY", rateBps, name: "NYC" }] });
    expect((await rate(887.555)).status).toBe(400);
    expect((await rate(887.5)).status).toBe(200);
    const [saved] = await sql`select manual_rates from tax_settings where site_id = ${id}`;
    expect(saved.manual_rates[0].rateBps).toBe(887.5);

    await sql`update sites set status = 'live' where id = ${id}`;
    const buyer = new Client();
    const base_ = `/_sites/dinar-${stamp}/api`;
    const cart = await buyer.post(`${base_}/cart`, { productId: made.json.id, quantity: 1 });
    await trackCart(cleanup, cart.json.token);
    const at = await buyer.patch(`${base_}/cart/${cart.json.token}`, {
      email: `dinar-${stamp}@example.com`,
      shippingAddress: { name: "A", line1: "1 Main St", city: "New York", province: "NY", postalCode: "10001", country: "US" },
    });
    expect(at.status, JSON.stringify(at.json)).toBe(200);
    expect(at.json, JSON.stringify(at.json)).toMatchObject({ currency: "KWD", totalMinor: 108_875_000 });
    const line = at.json.lines[0].id;
    const many = await buyer.patch(`${base_}/cart/${cart.json.token}`, { setQuantity: { lineId: line, quantity: 50 } });
    expect(many.status, JSON.stringify(many.json)).toBe(200);
    const pay = await buyer.post(`${base_}/checkout/session`, { cartToken: cart.json.token, rail: "stripe" });
    expect(pay.status, JSON.stringify(pay.json)).toBe(409);
    expect(JSON.stringify(pay.json)).toMatch(/too large/);
  }, 60_000);

  it("prices a product in what the store sells in when nobody says", async () => {
    const site = await merchant.post("/api/sites", { name: `Euro ${stamp}`, slug: `euro-${stamp}` });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    cleanup.siteIds.push(site.json.id);
    const first = await merchant.post("/api/products", { siteId: site.json.id, name: "Tasse", priceCents: 900, currency: "EUR" });
    const second = await merchant.post("/api/products", { siteId: site.json.id, name: "Teller", priceCents: 900 });
    expect([first.json.currency, second.json.currency]).toEqual(["EUR", "EUR"]);
  }, 60_000);

  it("gives names in any script an address each, and still refuses the same thing twice", async () => {
    const made = [await product({ name: "抹茶" }), await product({ name: "緑茶" }), await product({ name: "Crème brûlée" })];
    expect(made.map((m) => m.status)).toEqual([201, 201, 201]);
    expect(made.map((m) => m.json.slug)).toEqual(["product", "product-2", "creme-brulee"]);
    expect((await product({ name: "緑茶" })).status).toBe(409);
    expect((await product({ name: "Creme brulee", slug: "creme-brulee" })).status).toBe(409);

    const cats = [await merchant.post("/api/categories", { siteId, name: "衣類" }), await merchant.post("/api/categories", { siteId, name: "雑貨" })];
    expect(cats.map((c) => c.json.slug)).toEqual(["category", "category-2"]);
    const lists = [await merchant.invoke("catalog.createCollection", { siteId, title: "新着" }), await merchant.invoke("catalog.createCollection", { siteId, title: "人気" })];
    expect(lists.map((c) => c.json.result.handle)).toEqual(["collection", "collection-2"]);

    // An import puts each product in its own category, uses one already there, and is refused when run again.
    const commit = () =>
      merchant.post("/api/import/commit", {
        items: [
          { tempId: "i1", name: "帽子", slug: "product", priceCents: 100 },
          { tempId: "i2", name: "本", slug: "product", priceCents: 100 },
        ],
        categories: [{ tempId: "c1", name: "雑貨" }, { tempId: "c2", name: "書籍" }],
        allocations: [{ tempId: "i1", siteId, categoryTempId: "c1" }, { tempId: "i2", siteId, categoryTempId: "c2" }],
      });
    const first = await commit();
    expect(first.json.failed).toEqual([]);
    expect(first.json.createdProducts.map((p: any) => [p.name, p.slug, p.category.name, p.currency])).toEqual([
      ["帽子", "product-3", "雑貨", "USD"],
      ["本", "product-4", "書籍", "USD"],
    ]);
    expect(first.json.createdCategories.map((c: any) => c.name)).toEqual(["書籍"]);
    const again = await commit();
    expect(again.json.createdProducts).toEqual([]);
    expect(again.json.failed).toHaveLength(2);
  }, 120_000);

  it("opens a product named with a number by its address, and another by its id", async () => {
    const named = String(products[0].id);
    const book = await product({ name: named });
    expect(book.json.slug).toBe(named);
    expect((await merchant.get(`/api/products/${named}?siteId=${siteId}`)).json.id).toBe(book.json.id);
    expect((await merchant.get(`/api/products/${named}`)).json.id).toBe(products[0].id);
    const lone = await product({ name: "2147483600" });
    expect((await merchant.get("/api/products/2147483600")).json.id).toBe(lone.json.id);
    expect((await merchant.get("/api/products/99999999999999")).status).toBe(404);
  }, 60_000);

  it("keeps official-looking addresses for Markii, and finds one for a store whose name makes none", async () => {
    expect((await merchant.post("/api/sites", { name: "Mine", slug: "billing" })).status).toBe(400);
    expect((await merchant.post("/api/sites", { name: "Support" })).status).toBe(409);
    expect((await merchant.patch(`/api/sites/${siteId}`, { slug: "markii-help" })).status).toBe(400);
    const site = await merchant.post("/api/sites", { name: "東京の店" });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    cleanup.siteIds.push(site.json.id);
    expect(site.json.slug).toMatch(/^store(-\d+)?$/);
  }, 60_000);

  it("serves a merchant's own domain that starts with app.", async () => {
    const host = `app.catalogue-${stamp}.example`;
    await sql`update sites set custom_domain = ${host}, domain_status = 'verified', domain_verified_at = now(),
      domain_verification_token = ${"0".repeat(32)} where id = ${siteId}`;
    const page = await statusAt(host, "/llms.txt");
    expect(page.status).toBe(200);
    expect(page.body).toContain("Test Store catalogue-rules");
  }, 60_000);
});
