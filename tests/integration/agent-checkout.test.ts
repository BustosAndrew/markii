import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackCart, trackOrderCascade } from "./helpers";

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

  /**
   * The card steps in agent.md, followed literally, and the merchant's say over
   * them (D57). Card is advertised only once it can be taken (D58), so the org
   * gets a connected account; without Markii's own key no store can take cards.
   */
  it.skipIf(!process.env.STRIPE_SECRET_KEY)("lets an agent fill a cart for card checkout, and publishes the merchant's refusal", async () => {
    const agentMd = async () => (await shopper.getRaw(`/_sites/${slug}/agent.md`)).text;
    const set = (paymentProviders: Record<string, boolean>) => merchant.patch(`/api/sites/${slug}`, { paymentProviders });

    expect((await set({ x402: true, stripe: true })).status).toBe(200);
    expect(await agentMd()).not.toContain("Purchase by card");
    const [{ org_id: orgId }] = await sql`select org_id from sites where slug = ${slug}`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`${orgId}-stripe`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: "acct_test", chargesEnabled: "true" })})`;
    expect(await agentMd()).toContain("on their behalf");

    const product = await shopper.get(`/_sites/${slug}/api/products/${products[0].slug}`);
    expect(product.status, JSON.stringify(product.json)).toBe(200);
    const variant = product.json.variants.find((v: any) => v.priceMinor === 1800);
    const cart = await shopper.post(`/_sites/${slug}/api/cart`, { productId: product.json.id, variantId: variant.id, quantity: 1 });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    expect(cart.json.lines).toHaveLength(1);
    expect(cart.json.subtotalMinor).toBe(1800);
    expect((await shopper.getRaw(`/_sites/${slug}/cart?recover=${cart.json.token}`)).status).toBe(200);

    expect((await set({ x402: true, stripe: true, agentCheckout: false })).status).toBe(200);
    expect(await agentMd()).toContain("asks agents not to");
    // A client that knows only the rails must not undo the refusal.
    const rails = await set({ x402: true, stripe: true });
    expect(rails.json.paymentProviders.agentCheckout).toBe(false);
    expect(await agentMd()).not.toContain("on their behalf");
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

  it("charges a required add-on as a shopper's cart does, and itemises it beside the challenge", async () => {
    // Test Product Two ($19.00) is required with every unit — the cart has always added it; this rail did not.
    await sql`update products set add_ons = ${sql.json([{ productId: products[1].id, mandatory: true }])} where id = ${products[0].id}`;
    try {
      const body = { productId: products[0].id, variantId: largeId, quantity: 1 };
      const quote = await checkout(body);
      expect(quote.status, JSON.stringify(quote.json)).toBe(402);
      // $18.00 + $19.00, in USDC base units.
      expect(quote.json.accepts[0].maxAmountRequired).toBe("37000000");
      expect(quote.json.quote).toMatchObject({
        unitPriceMinor: 1800,
        addOns: [{ productId: products[1].id, unitPriceMinor: 1900, required: true }],
        totalMinor: 3700,
      });

      const { BASE_URL } = await import("./setup");
      const paid = await fetch(`${BASE_URL}/_sites/${slug}/api/checkout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-payment": Buffer.from(JSON.stringify({ txHash: `0xaddon${Date.now().toString(16)}`, from: "0xagent" })).toString("base64"),
        },
        body: JSON.stringify(body),
      }).then((r) => r.json());
      expect(paid.success, JSON.stringify(paid)).toBe(true);
      await trackOrderCascade(cleanup, paid.order.id);
      expect(paid.order.amountCents).toBe(3700);

      const [line] = await sql`select unit_price_minor, subtotal_minor, add_ons from order_lines where order_id = ${paid.order.id}`;
      expect(line).toMatchObject({ unit_price_minor: 1800, subtotal_minor: 3700 });
      expect(line.add_ons).toMatchObject([{ productId: products[1].id, unitPriceMinor: 1900 }]);
    } finally {
      await sql`update products set add_ons = '[]'::jsonb where id = ${products[0].id}`;
    }
  });

  it("states the required add-on wherever the price is quoted, before the cart charges it", async () => {
    // The page said $14–$18 and the JSON-LD agreed, while the cart charged $37 for the large one.
    await sql`update products set add_ons = ${sql.json([{ productId: products[1].id, mandatory: true }])} where id = ${products[0].id}`;
    try {
      const page = await shopper.getRaw(`/_sites/${slug}/p/${products[0].slug}`);
      expect(page.status).toBe(200);
      // React separates adjacent text with comments; read the text as a shopper would.
      const text = page.text.replace(/<!-- -->/g, "");
      expect(text).toMatch(new RegExp(`Required add-on: <a href="[^"]*/p/${products[1].slug}">${products[1].name}</a> \\(\\+\\$19\\.00\\)`));
      expect(page.text).toContain(`"lowPrice":"33.00","highPrice":"37.00"`);
      expect(page.text).toContain(`"@type":"CompoundPriceSpecification"`);

      const read = await shopper.get(`/_sites/${slug}/api/products/${products[0].slug}`);
      expect(read.status, JSON.stringify(read.json)).toBe(200);
      expect(read.json.requiredAddOns).toEqual([
        { productId: products[1].id, slug: products[1].slug, name: products[1].name, priceMinor: 1900 },
      ]);

      const cart = await shopper.post(`/_sites/${slug}/api/cart`, { productId: products[0].id, variantId: largeId, quantity: 1 });
      expect(cart.status, JSON.stringify(cart.json)).toBe(201);
      await trackCart(cleanup, cart.json.token);
      expect(cart.json.lines[0]).toMatchObject({
        unitPriceMinor: 1800,
        lineTotalMinor: 3700,
        addOns: [{ productId: products[1].id, name: products[1].name, unitPriceMinor: 1900, mandatory: true }],
      });
    } finally {
      await sql`update products set add_ons = '[]'::jsonb where id = ${products[0].id}`;
    }
  });

  it("sells an optional add-on only when it is chosen — on the page, in the cart and to an agent", async () => {
    // Product Two ($19) required, Product Three ($38) optional: shoppers could not choose one at all before.
    await sql`update products set add_ons = ${sql.json([
      { productId: products[1].id, mandatory: true },
      { productId: products[2].id, mandatory: false },
    ])} where id = ${products[0].id}`;
    const [required, optional] = [products[1], products[2]];
    try {
      const page = await shopper.getRaw(`/_sites/${slug}/p/${products[0].slug}`);
      expect(page.status).toBe(200);
      const text = page.text.replace(/<!-- -->/g, "");
      expect(text).toContain(`Add ${optional.name} (+$38.00)`);
      expect(page.text).toContain(`"addOn":[{"@type":"Offer","name":"${optional.name}","price":"38.00"`);
      expect(page.text).toContain(`"productID":"${optional.id}"`);
      // Offered, not charged: the offers' prices carry the required add-on only.
      expect(page.text).toContain(`"lowPrice":"33.00","highPrice":"37.00"`);

      const read = await shopper.get(`/_sites/${slug}/api/products/${products[0].slug}`);
      expect(read.status, JSON.stringify(read.json)).toBe(200);
      expect(read.json.optionalAddOns).toEqual([{ productId: optional.id, slug: optional.slug, name: optional.name, priceMinor: 3800 }]);

      // Without it, with it, and with it again — naming the required one and an id never offered, which change nothing.
      const created = await shopper.post(`/_sites/${slug}/api/cart`, { productId: products[0].id, variantId: largeId, quantity: 1 });
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      await trackCart(cleanup, created.json.token);
      const add = (addOnIds: number[]) =>
        shopper.patch(`/_sites/${slug}/api/cart/${created.json.token}`, { add: { productId: products[0].id, variantId: largeId, quantity: 1, addOnIds } });
      expect((await add([optional.id])).status).toBe(200);
      const cart = await add([required.id, optional.id, 999_999]);
      expect(cart.status, JSON.stringify(cart.json)).toBe(200);
      const lines = [...cart.json.lines]
        .sort((a: any, b: any) => a.quantity - b.quantity)
        .map((l: any) => [l.quantity, l.lineTotalMinor, l.addOns.map((a: any) => a.productId).sort()]);
      expect(lines).toEqual([
        [1, 1800 + 1900, [required.id]],
        [2, 2 * (1800 + 1900 + 3800), [required.id, optional.id].sort()],
      ]);

      // Each line offers the optional one, so the choice can change in the cart.
      for (const l of cart.json.lines) {
        expect(l.optionalAddOns).toEqual([{ productId: optional.id, name: optional.name, unitPriceMinor: 3800 }]);
      }
      const plain = cart.json.lines.find((l: any) => l.quantity === 1);
      const setAddOns = (lineId: number, addOnIds: number[]) =>
        shopper.patch(`/_sites/${slug}/api/cart/${created.json.token}`, { setAddOns: { lineId, addOnIds } });
      // Ticking it on the plain line makes it the other line's twin, so the two merge.
      const merged = await setAddOns(plain.id, [optional.id]);
      expect(merged.status, JSON.stringify(merged.json)).toBe(200);
      expect(merged.json.lines.map((l: any) => [l.quantity, l.lineTotalMinor])).toEqual([[3, 3 * (1800 + 1900 + 3800)]]);
      // Unticking it leaves the required one, which no choice can remove.
      const unticked = await setAddOns(merged.json.lines[0].id, []);
      expect(unticked.status, JSON.stringify(unticked.json)).toBe(200);
      expect(unticked.json.lines.map((l: any) => [l.quantity, l.lineTotalMinor, l.addOns.map((a: any) => a.productId)])).toEqual([
        [3, 3 * (1800 + 1900), [required.id]],
      ]);
      expect((await setAddOns(plain.id, [optional.id])).status).toBe(404);

      // An agent names it the same way, and is refused one the product does not offer — before paying.
      const refused = await checkout({ productId: products[0].id, variantId: largeId, quantity: 1, addOnIds: [999_999] });
      expect(refused.status, JSON.stringify(refused.json)).toBe(409);
      expect(refused.json.addOns.map((a: any) => [a.productId, a.required])).toEqual([
        [required.id, true],
        [optional.id, false],
      ]);
      expect(JSON.stringify(refused.json)).not.toContain("accepts");

      const body = { productId: products[0].id, variantId: largeId, quantity: 1, addOnIds: [optional.id] };
      const quote = await checkout(body);
      expect(quote.status, JSON.stringify(quote.json)).toBe(402);
      expect(quote.json.quote).toMatchObject({
        totalMinor: 1800 + 1900 + 3800,
        addOns: [
          { productId: required.id, required: true },
          { productId: optional.id, required: false },
        ],
      });

      const { BASE_URL } = await import("./setup");
      const paid = await fetch(`${BASE_URL}/_sites/${slug}/api/checkout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-payment": Buffer.from(JSON.stringify({ txHash: `0xoptional${Date.now().toString(16)}`, from: "0xagent" })).toString("base64"),
        },
        body: JSON.stringify(body),
      }).then((r) => r.json());
      expect(paid.success, JSON.stringify(paid)).toBe(true);
      await trackOrderCascade(cleanup, paid.order.id);
      expect(paid.order.amountCents).toBe(7500);
      const [line] = await sql`select subtotal_minor, add_ons from order_lines where order_id = ${paid.order.id}`;
      expect(line.subtotal_minor).toBe(7500);
      expect(line.add_ons.map((a: any) => a.productId).sort()).toEqual([required.id, optional.id].sort());
    } finally {
      await sql`update products set add_ons = '[]'::jsonb where id = ${products[0].id}`;
    }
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
