import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackOrderCascade } from "./helpers";

/**
 * The x402 agent checkout and variants (`app/%5Fsites/[site]/api/checkout`).
 *
 * It used to buy a product's first variant whatever the agent wanted, and
 * charge the product's own price for it — while a shopper's cart charged the
 * variant's. So an agent paid $14 for what a shopper paid $18, and got a size
 * it never chose. The agent now names the variant, pays its price, and reads
 * that price off the product page's JSON-LD first.
 *
 * It also sold members-only products and recurring memberships to anyone with
 * USDC, which `agent.md` said it would not.
 */
describe("agent checkout with variants", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  let slug: string;
  let products: any[];
  let smallId: number;
  let largeId: number;
  let tierId: number;

  const checkout = (body: Record<string, unknown>) => shopper.post(`/_sites/${slug}/api/checkout`, body);

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "agent-checkout");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "agent-checkout", { orgId });
    slug = store.slug;
    products = store.products;

    const options = await merchant.invoke("catalog.setProductOptions", {
      productId: products[0].id,
      options: [{ name: "Size", position: 0, values: ["S", "L"] }],
      defaultPriceMinor: 1400,
    });
    expect(options.status, JSON.stringify(options.json)).toBe(200);
    const vs = await sql`select id from variants where product_id = ${products[0].id} order by position, id`;
    for (const v of vs) cleanup.variantIds.push(v.id);
    [smallId, largeId] = [vs[0].id, vs[1].id];
    // The large one costs more than the product — the case the old checkout undercharged.
    await sql`update variants set price_minor = 1800 where id = ${largeId}`;

    const [loc] = await sql`insert into locations (site_id, name, is_default) values (${store.site.id}, 'Agent', true) returning id`;
    cleanup.locationIds.push(loc.id);
    for (const id of [smallId, largeId]) {
      await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
        values (${id}, ${loc.id}, 4, 'test seed', 'system')`;
    }

    const tier = await merchant.invoke("memberships.createTier", { siteId: store.site.id, name: "Gold" });
    expect(tier.status, JSON.stringify(tier.json)).toBe(200);
    tierId = tier.json.result.id;
  }, 120_000);

  afterAll(async () => {
    await cleanup.run();
  });

  it("refuses to guess a variant, and lists each with its own price", async () => {
    const r = await checkout({ productId: products[0].id, quantity: 1 });
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.error).toMatch(/variantId/);
    expect(r.json.variants.map((v: any) => [v.id, v.priceMinor])).toEqual([
      [smallId, 1400],
      [largeId, 1800],
    ]);
  });

  it("answers 404 for a variant of another product", async () => {
    const r = await checkout({ productId: products[1].id, variantId: smallId, quantity: 1 });
    expect(r.status, JSON.stringify(r.json)).toBe(404);
  });

  it("quotes and charges the chosen variant's own price, as the cart does", async () => {
    const quote = await checkout({ productId: products[0].id, variantId: largeId, quantity: 1 });
    expect(quote.status, JSON.stringify(quote.json)).toBe(402);
    // USDC base units (6 decimals) for $18.00 — not the product's $14.00.
    expect(JSON.stringify(quote.json)).toContain("18000000");
    expect(JSON.stringify(quote.json)).not.toContain("14000000");

    const { BASE_URL } = await import("./setup");
    const paid = await fetch(`${BASE_URL}/_sites/${slug}/api/checkout`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-payment": Buffer.from(JSON.stringify({ txHash: `0xvariant${Date.now().toString(16)}`, from: "0xagent" })).toString("base64"),
      },
      body: JSON.stringify({ productId: products[0].id, variantId: largeId, quantity: 1 }),
    }).then((r) => r.json());
    expect(paid.success, JSON.stringify(paid)).toBe(true);
    await trackOrderCascade(cleanup, paid.order.id);
    expect(paid.order).toMatchObject({ amountCents: 1800, variant: { id: largeId, title: "L" } });

    const [line] = await sql`select variant_id, variant_title, unit_price_minor from order_lines where order_id = ${paid.order.id}`;
    expect(line).toMatchObject({ variant_id: largeId, variant_title: "L", unit_price_minor: 1800 });
  });

  it("publishes each variant's price and id in the product page's JSON-LD, and an example that names one", async () => {
    const page = await shopper.getRaw(`/_sites/${slug}/p/${products[0].slug}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain(`"@type":"AggregateOffer"`);
    expect(page.text).toContain(`"lowPrice":"14.00","highPrice":"18.00"`);
    expect(page.text).toContain(`"identifier":"${largeId}"`);
    // The page escapes the quotes inside its <pre>, so match the id alone.
    expect(page.text).toMatch(new RegExp(`variantId(&quot;|")?: ${smallId}`));
  });

  it("refuses a members-only product before the challenge, and offers no agent example for it", async () => {
    await sql`update products set requires_tier_id = ${tierId} where id = ${products[2].id}`;
    const r = await checkout({ productId: products[2].id, quantity: 1 });
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.code ?? r.json.error).toBeTruthy();
    expect(JSON.stringify(r.json)).not.toContain("accepts");
    const page = await shopper.getRaw(`/_sites/${slug}/p/${products[2].slug}`);
    expect(page.text).not.toContain("Buy via agent");
  });

  it("refuses a recurring membership, which has no shopper to renew", async () => {
    await sql`update products set grants_tier_id = ${tierId}, grants_renewal_interval = 'month' where id = ${products[1].id}`;
    const r = await checkout({ productId: products[1].id, quantity: 1 });
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.error).toMatch(/recurring membership/);
  });
});

/**
 * Listings price a variant product as its variants are charged — the cheapest
 * to the dearest — never at the product's own stored price, which nothing
 * keeps in step with them (`lib/commerce/live-stock.ts`).
 */
describe("variant price ranges on storefront listings", () => {
  const cleanup = new Cleanup();
  const shopper = new Client();
  let slug: string;
  let product: any;

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "price-range");
    slug = store.slug;
    product = store.products[0];
    // Stored at one price; the variants are charged two others.
    await sql`update products set price_cents = 1400 where id = ${product.id}`;
    const vs = await sql`insert into variants (product_id, title, option_values, price_minor, position)
      values (${product.id}, 'S', ${sql.json({ Size: "S" })}, 1600, 0),
             (${product.id}, 'L', ${sql.json({ Size: "L" })}, 1800, 1) returning id`;
    for (const v of vs) cleanup.variantIds.push(v.id);
  }, 120_000);

  afterAll(async () => {
    await cleanup.run();
  });

  it("shows the range on the home page and product page, and lists it in llms.txt and agent.md", async () => {
    for (const path of ["", `/p/${product.slug}`]) {
      const page = await shopper.getRaw(`/_sites/${slug}${path}`);
      expect(page.status).toBe(200);
      expect(page.text).toContain("$16.00 – $18.00");
      expect(page.text).not.toContain("$14.00");
    }
    expect((await shopper.getRaw(`/_sites/${slug}/llms.txt`)).text).toContain(`— $16.00 – $18.00`);
    expect((await shopper.getRaw(`/_sites/${slug}/agent.md`)).text).toContain(`— $16.00 – $18.00 —`);
  });

  it("answers the read API and search with the cheapest price and the dearest beside it", async () => {
    const read = await shopper.get(`/_sites/${slug}/api/products/${product.slug}`);
    expect(read.status, JSON.stringify(read.json)).toBe(200);
    expect(read.json).toMatchObject({ priceMinor: 1600, priceMaxMinor: 1800 });

    const found = await shopper.get(`/_sites/${slug}/api/search?q=${encodeURIComponent(product.name)}`);
    expect(found.status).toBe(200);
    const hit = found.json.results.find((r: any) => r.slug === product.slug);
    expect(hit).toMatchObject({ priceMinor: 1600, priceMaxMinor: 1800 });
  });
});
