import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Discounts, shipping, tax, and the metering base (§18.5, §18.6, §17).
 *
 * The through-line is D33: a money component carries a `state`, and only a
 * component whose absence would cost someone real money blocks a sale.
 */
describe("pricing", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  let slug: string;
  let site: any;
  let p1: any;
  let p2: any;
  let p3: any;
  let shipVariant: any;
  let locationId: number;

  const cart = (p = "") => `/_sites/${slug}/api/cart${p}`;
  const checkout = (p = "") => `/_sites/${slug}/api/checkout${p}`;

  /**
   * Sets the store's tax provider, creating the row if it is not there.
   *
   * A bare `UPDATE` is a no-op when no `tax_settings` row exists yet, which
   * makes any test using one silently depend on an earlier test in the file
   * having inserted it — it then passes in a full run and quietly measures
   * the wrong provider when run alone. Found while falsifying the Stripe Tax
   * tests below, which is exactly what that exercise is for.
   */
  const setProvider = async (provider: "none" | "manual" | "stripe") => {
    await sql`insert into tax_settings (site_id, provider) values (${site.id}, ${provider})
      on conflict (site_id) do update set provider = ${provider}`;
  };

  const mkDiscount = async (row: Record<string, unknown>) => {
    const [d] = await sql`insert into discounts ${sql({ site_id: site.id, currency: "USD", ...row } as any)}
      returning *`;
    cleanup.discountIds.push(d.id);
    return d;
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "pricing");
    slug = store.slug;
    site = store.site;
    // p1 gets an option below, so what buys a plain product uses p3.
    [p1, p2, p3] = store.products;

    const [loc] = await sql`insert into locations (site_id, name, is_default)
      values (${site.id}, 'Pricing Location', true) returning *`;
    locationId = loc.id;
    cleanup.locationIds.push(loc.id);

    const [v] = await sql`insert into variants (product_id, title, option_values, price_minor,
      weight_grams, requires_shipping, inventory_policy)
      values (${p1.id}, 'Shippable', '{"Pricing":"ship"}'::jsonb, 2000, 500, true, 'continue')
      returning *`;
    shipVariant = v;
    cleanup.variantIds.push(v.id);
    await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
      values (${v.id}, ${locationId}, 100, 'pricing seed', 'system')`;

    const [zone] = await sql`insert into shipping_zones (site_id, name, countries)
      values (${site.id}, 'Test US', '["US"]'::jsonb) returning *`;
    cleanup.shippingZoneIds.push(zone.id);
    await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor)
      values (${zone.id}, 'Standard', 'flat', 'USD', 800)`;
    await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor, min_subtotal_minor)
      values (${zone.id}, 'Free over 50', 'free_over_threshold', 'USD', 0, 5000)`;
  });

  afterAll(async () => {
    await cleanup.run();
  });

  /** A cart holding shippable items, with an address and a chosen rate. */
  async function shippableCart(quantity: number) {
    const c = await client.post(cart(), {
      productId: p1.id,
      variantId: shipVariant.id,
      quantity,
    });
    await trackCart(cleanup, c.json.token);
    const rates = await client.post(cart(`/${c.json.token}/shipping-rates`), {
      address: { name: "Ada Lovelace", country: "US", line1: "1 Test St", city: "Denver", province: "CO" },
    });
    return { token: c.json.token as string, rates: rates.json };
  }

  describe("shipping", () => {
    it("blocks checkout when a shippable cart has no rate selected", async () => {
      const { token } = await shippableCart(1);
      const g = await client.get(cart(`/${token}`));

      expect(g.json.shipping.state).toBe("not_configured");
      expect(g.json.totalState).toBe("provisional");

      const s = await client.post(checkout("/session"), { cartToken: token, rail: "x402" });
      expect(s.status).toBe(409);
      expect(JSON.stringify(s.json)).toMatch(/shipping/i);
    });

    it("prices a selected rate and makes the total final", async () => {
      const { token, rates } = await shippableCart(1);
      const standard = rates.rates.find((r: any) => r.name === "Standard");

      await client.patch(cart(`/${token}`), { shippingRateId: standard.id });
      const g = await client.get(cart(`/${token}`));

      expect(g.json.shipping.state).toBe("calculated");
      expect(g.json.shipping.amountMinor).toBe(800);
      expect(g.json.totalMinor).toBe(2000 + 800);
      expect(g.json.totalState).toBe("final");
    });

    it("withholds a free-shipping rate below its threshold and offers it above", async () => {
      // D35: minSubtotalMinor is an eligibility bound, not a discount line.
      const below = await shippableCart(1); // 2000
      expect(below.rates.rates.find((r: any) => r.type === "free_over_threshold")).toBeUndefined();

      const above = await shippableCart(3); // 6000
      const free = above.rates.rates.find((r: any) => r.type === "free_over_threshold");
      expect(free).toBeDefined();
      expect(free.priceMinor).toBe(0);
    });

    /** Read as a bare number, the $8.00 rate cost this shopper ¥800 (D122). */
    it("offers a rate only to a cart in its own currency", async () => {
      const [yen] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock, enabled, requires_shipping)
        values (${site.id}, 'Yunomi', ${`yunomi-${Date.now()}`}, 3000, 'JPY', 20, true, true) returning id`;
      const c = await client.post(cart(), { productId: yen.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);
      const address = { name: "Ada Lovelace", country: "US", line1: "1 Test St", city: "Denver", province: "CO" };
      const quote = async () => (await client.post(cart(`/${c.json.token}/shipping-rates`), { address })).json;
      expect(await quote()).toMatchObject({ state: "no_zone", rates: [] });

      const [zone] = await sql`select id from shipping_zones where site_id = ${site.id}`;
      const [rate] = await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor)
        values (${zone.id}, 'Yamato', 'flat', 'JPY', 900) returning id`;
      expect((await quote()).rates.map((r: any) => [r.name, r.priceMinor])).toEqual([["Yamato", 900]]);
      await sql`delete from shipping_rates where id = ${rate.id}`;
    });

    it("withdraws free shipping when the cart shrinks below the threshold", async () => {
      const { token, rates } = await shippableCart(3);
      const free = rates.rates.find((r: any) => r.type === "free_over_threshold");
      await client.patch(cart(`/${token}`), { shippingRateId: free.id });

      let g = await client.get(cart(`/${token}`));
      expect(g.json.shipping.state).toBe("calculated");
      expect(g.json.totalMinor).toBe(6000);

      await client.patch(cart(`/${token}`), {
        setQuantity: { lineId: g.json.lines[0].id, quantity: 1 },
      });
      g = await client.get(cart(`/${token}`));

      // The selection stopped applying. It must not silently stay free.
      expect(g.json.shipping.state).toBe("not_configured");
      expect(g.json.totalState).toBe("provisional");
    });

    it("does not ship to an unserved country", async () => {
      const { token } = await shippableCart(1);
      const r = await client.post(cart(`/${token}/shipping-rates`), {
        address: { name: "Ada Lovelace", country: "JP", line1: "1 Test St", city: "Tokyo" },
      });
      expect(r.json.state).toBe("no_zone");
      expect(r.json.rates).toHaveLength(0);
    });
  });

  describe("tax", () => {
    afterAll(async () => {
      await sql`delete from tax_settings where site_id = ${site.id}`;
    });

    it("adds no tax line when the store has configured none", async () => {
      await sql`delete from tax_settings where site_id = ${site.id}`;
      const { token, rates } = await shippableCart(1);
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });

      const g = await client.get(cart(`/${token}`));
      expect(g.json.tax.state).toBe("none");
      // `none` never blocks — the store's listed prices stand.
      expect(g.json.totalState).toBe("final");
    });

    it("calculates exclusive tax on subtotal plus shipping", async () => {
      await sql`insert into tax_settings (site_id, provider, prices_include_tax, manual_rates)
        values (${site.id}, 'manual', false,
          ${sql.json([{ country: "US", province: "CO", rateBps: 875, name: "CO" }])})
        on conflict (site_id) do update set provider = 'manual', prices_include_tax = false,
          manual_rates = ${sql.json([{ country: "US", province: "CO", rateBps: 875, name: "CO" }])}`;

      const { token, rates } = await shippableCart(2); // 4000
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });

      const g = await client.get(cart(`/${token}`));
      // Most jurisdictions tax delivery, so the base is 4000 + 800 = 4800.
      expect(g.json.tax.state).toBe("calculated");
      expect(g.json.tax.amountMinor).toBe(Math.floor((4800 * 875 + 5000) / 10000));
      expect(g.json.totalMinor).toBe(4000 + 800 + g.json.tax.amountMinor);
    });

    it("blocks checkout for a destination the merchant has no rate for", async () => {
      const { token } = await shippableCart(1);
      await client.patch(cart(`/${token}`), {
        shippingAddress: { name: "Ada Lovelace", country: "JP", line1: "1 Test St", city: "Tokyo" },
      });

      const g = await client.get(cart(`/${token}`));
      expect(g.json.tax.state).toBe("not_configured");
      expect(g.json.totalState).toBe("provisional");

      const s = await client.post(checkout("/session"), { cartToken: token, rail: "x402" });
      expect(s.status).toBe(409);
    });

    it("extracts rather than adds when prices are tax-inclusive", async () => {
      await sql`update tax_settings set prices_include_tax = true where site_id = ${site.id}`;
      const { token, rates } = await shippableCart(2);
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });

      const g = await client.get(cart(`/${token}`));
      // Inclusive tax is already inside the price, so the total does not move.
      expect(g.json.tax.amountMinor).toBe(0);
      expect(g.json.totalMinor).toBe(4800);
      expect(g.json.tax.note).toMatch(/Includes/);
    });

    /**
     * Until 2026-12-23 a manual rate taxed what the merchant had marked not
     * taxable (D46, reversed by D60). The refund is here too: it must not return
     * tax on the item that carried none.
     */
    it("does not tax what the merchant marked not taxable, or refund tax on it", async () => {
      const rate = [{ country: "US", province: "CO", rateBps: 875, name: "CO" }];
      await sql`insert into tax_settings (site_id, provider, prices_include_tax, manual_rates)
        values (${site.id}, 'manual', false, ${sql.json(rate)})
        on conflict (site_id) do update set provider = 'manual', prices_include_tax = false,
          manual_rates = ${sql.json(rate)}`;
      await sql`update variants set taxable = false where id = ${shipVariant.id}`;

      try {
        const { token, rates } = await shippableCart(2); // 4000 + 800 shipping
        await client.patch(cart(`/${token}`), {
          shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
        });
        const alone = await client.get(cart(`/${token}`));
        expect(alone.json.tax).toMatchObject({ state: "calculated", amountMinor: 0, breakdown: [] });
        expect(alone.json.totalMinor).toBe(4800);

        // A taxed product beside it: tax on that, and on its share of delivery.
        await client.patch(cart(`/${token}`), { add: { productId: p2.id, quantity: 1 } });
        const mixed = await client.get(cart(`/${token}`));
        const base = p2.price_cents + Math.round((800 * p2.price_cents) / (4000 + p2.price_cents));
        const tax = Math.floor((base * 875 + 5000) / 10000);
        expect(mixed.json.tax.amountMinor).toBe(tax);
        expect(mixed.json.totalState).toBe("final");

        const session = await client.post(checkout("/session"), { cartToken: token, rail: "x402" });
        expect(session.status, JSON.stringify(session.json)).toBe(201);
        cleanup.checkoutSessionIds.push(session.json.id);
        const paid = await client.post(checkout(`/session/${session.json.id}/complete`), {
          paymentReference: `0xuntaxed${Date.now().toString(16)}`,
        });
        expect(paid.status, JSON.stringify(paid.json)).toBe(200);
        await trackOrderCascade(cleanup, paid.json.orderId);
        const lines = await sql`select product_id, tax_minor from order_lines where order_id = ${paid.json.orderId}`;
        expect(Object.fromEntries(lines.map((l) => [l.product_id, l.tax_minor]))).toEqual({ [p1.id]: 0, [p2.id]: tax });
      } finally {
        await sql`update variants set taxable = true where id = ${shipVariant.id}`;
      }
    });

    /** The same setting on products without options, alone, as an add-on, and once they gain options. */
    it("does not tax a product without options that is marked not taxable", async () => {
      const rate = [{ country: "US", province: "CO", rateBps: 875, name: "CO" }];
      await sql`insert into tax_settings (site_id, provider, prices_include_tax, manual_rates)
        values (${site.id}, 'manual', false, ${sql.json(rate)})
        on conflict (site_id) do update set provider = 'manual', prices_include_tax = false,
          manual_rates = ${sql.json(rate)}`;
      const address = { name: "Ada Lovelace", country: "US", line1: "1 Test St", city: "Denver", province: "CO" };
      const [plain] = await sql`insert into products (site_id, name, slug, price_cents, stock, taxable)
        values (${site.id}, 'Plain untaxed', ${`plain-untaxed-${Date.now()}`}, 1000, 50, false) returning *`;

      try {
        const alone = await client.post(cart(), { productId: plain.id, quantity: 1 });
        await trackCart(cleanup, alone.json.token);
        await client.patch(cart(`/${alone.json.token}`), { shippingAddress: address });
        const untaxed = await client.get(cart(`/${alone.json.token}`));
        expect(untaxed.json.tax).toMatchObject({ state: "calculated", amountMinor: 0, breakdown: [] });

        // Beside a taxed product, then as that product's add-on: tax on the taxed one only.
        const tax = Math.floor((p2.price_cents * 875 + 5000) / 10000);
        await client.patch(cart(`/${alone.json.token}`), { add: { productId: p2.id, quantity: 1 } });
        expect((await client.get(cart(`/${alone.json.token}`))).json.tax.amountMinor).toBe(tax);

        await sql`update products set add_ons = ${sql.json([{ productId: plain.id, mandatory: true }])} where id = ${p2.id}`;
        const withAddOn = await client.post(cart(), { productId: p2.id, quantity: 1 });
        await trackCart(cleanup, withAddOn.json.token);
        await client.patch(cart(`/${withAddOn.json.token}`), { shippingAddress: address });
        const added = await client.get(cart(`/${withAddOn.json.token}`));
        expect(added.json.subtotalMinor).toBe(p2.price_cents + 1000);
        expect(added.json.tax.amountMinor).toBe(tax);

        // The flag, not the shape of the cart, is what decided it.
        await sql`update products set taxable = true where id = ${plain.id}`;
        const both = await client.get(cart(`/${withAddOn.json.token}`));
        expect(both.json.tax.amountMinor).toBe(Math.floor(((p2.price_cents + 1000) * 875 + 5000) / 10000));
      } finally {
        await sql`update products set add_ons = '[]'::jsonb where id = ${p2.id}`;
        await sql`delete from products where id = ${plain.id}`;
      }
    });

    /**
     * Stripe Tax on a store that cannot reach it (§18.6).
     *
     * This test org has no connected Stripe account, which is the *specific*
     * refusal being pinned — not just "some 4xx". The repo's own history
     * (`docs/DECISIONS.md`, the domains suite) records a refusal test that
     * passed for the wrong reason, so the state, the reason, and the checkout
     * status are each asserted rather than inferred from one another.
     */
    it("refuses to guess when Stripe Tax is selected but the store is not connected", async () => {
      await setProvider("stripe");
      const { token, rates } = await shippableCart(1);
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });

      const g = await client.get(cart(`/${token}`));
      expect(g.json.tax.state).toBe("not_configured");
      expect(g.json.tax.amountMinor).toBe(0);
      // The reason has to name the missing thing. "Tax unavailable" sends a
      // merchant to support; "connect your Stripe account" does not.
      expect(g.json.tax.note).toMatch(/stripe/i);
      expect(g.json.totalState).toBe("provisional");

      const s = await client.post(checkout("/session"), { cartToken: token, rail: "x402" });
      expect(s.status).toBe(409);
    });

    it("caches nothing on the cart when Stripe could not answer", async () => {
      // A cached row for a calculation that never happened would be served to
      // the next render as a real answer. The cache may only ever hold what
      // Stripe actually said.
      await setProvider("stripe");
      const { token } = await shippableCart(1);
      await client.get(cart(`/${token}`));

      const [row] = await sql`select tax_calculation_id, tax_calculation_fingerprint,
        tax_calculation_result from carts where token = ${token}`;
      expect(row.tax_calculation_id).toBeNull();
      expect(row.tax_calculation_fingerprint).toBeNull();
      expect(row.tax_calculation_result).toBeNull();
    });

    it("leaves the Stripe Tax columns null all the way through a manual-rate sale", async () => {
      /**
       * The other half of the same rule. A manual-rate order has tax Stripe was
       * never asked about, so every id in the chain must stay null — a
       * populated `tax_transaction_id` here would mean Markii filed something on
       * a merchant's Stripe Tax report that Stripe never calculated.
       */
      await sql`insert into tax_settings (site_id, provider, prices_include_tax, manual_rates)
        values (${site.id}, 'manual', false,
          ${sql.json([{ country: "US", province: "CO", rateBps: 875, name: "CO" }])})
        on conflict (site_id) do update set provider = 'manual', prices_include_tax = false,
          manual_rates = ${sql.json([{ country: "US", province: "CO", rateBps: 875, name: "CO" }])}`;

      const { token, rates } = await shippableCart(1);
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });

      const g = await client.get(cart(`/${token}`));
      // The manual path still calculates — this is not a broken store.
      expect(g.json.tax.state).toBe("calculated");

      const s = await client.post(checkout("/session"), { cartToken: token, rail: "x402" });
      expect(s.status).toBe(201);

      const [session] = await sql`select tax_calculation_id, tax_minor
        from checkout_sessions where id = ${s.json.id}`;
      expect(session.tax_calculation_id).toBeNull();
      // Tax was charged; it just was not Stripe's. The two facts are separate.
      expect(session.tax_minor).toBeGreaterThan(0);
    });
  });

  describe("discounts", () => {
    it("applies a percentage code, rounded half-up", async () => {
      await mkDiscount({
        code: "PCT15", title: "15% off", type: "percentage", percentage_bps: 1500,
      });
      const c = await client.post(cart(), { productId: p3.id, quantity: 2 });
      await trackCart(cleanup, c.json.token);
      const sub = p3.price_cents * 2;

      const r = await client.post(cart(`/${c.json.token}/discount`), { code: "pct15" });
      expect(r.json.codeResult.applied).toBe(true);
      expect(r.json.discount.amountMinor).toBe(Math.floor((sub * 1500 + 5000) / 10000));
      expect(r.json.totalMinor).toBe(sub - r.json.discount.amountMinor);
    });

    it("caps a fixed discount at the cart total and never goes negative", async () => {
      await mkDiscount({ code: "HUGE", title: "Huge", type: "fixed", value_minor: 500_00 });
      const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);

      const r = await client.post(cart(`/${c.json.token}/discount`), { code: "HUGE" });
      expect(r.json.discount.amountMinor).toBe(p3.price_cents);
      expect(r.json.totalMinor).toBe(0);
    });

    it.each([
      ["expired", { code: "EXP", title: "E", type: "percentage", percentage_bps: 1000,
        ends_at: new Date(Date.now() - 86_400_000) }],
      ["not_started", { code: "SOON", title: "S", type: "percentage", percentage_bps: 1000,
        starts_at: new Date(Date.now() + 86_400_000) }],
      ["disabled", { code: "OFFD", title: "D", type: "percentage", percentage_bps: 1000,
        enabled: false }],
    ])("rejects a code with the specific reason %s", async (reason, row) => {
      await mkDiscount(row as Record<string, unknown>);
      const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);

      const r = await client.post(cart(`/${c.json.token}/discount`), {
        code: (row as any).code,
      });
      expect(r.status).toBe(422);
      expect(r.json.codeResult.reason.code).toBe(reason);
      // A code that can never apply is not kept on the cart.
      expect(r.json.discountCodes).not.toContain((row as any).code);
    });

    it("takes a fixed amount off prices in its own currency only, and a percentage off any", async () => {
      await mkDiscount({ code: "FIVEOFF", title: "Five off", type: "fixed", value_minor: 500 });
      await mkDiscount({ code: "TENTH", title: "Tenth", type: "percentage", percentage_bps: 1000 });
      await mkDiscount({ code: "TENTHMIN", title: "Tenth", type: "percentage", percentage_bps: 1000, minimum_subtotal_minor: 100 });
      const [yen] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock, enabled)
        values (${site.id}, 'Hashi', ${`hashi-${Date.now()}`}, 3000, 'JPY', 20, true) returning id`;
      const c = await client.post(cart(), { productId: yen.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);
      const apply = (code: string) => client.post(cart(`/${c.json.token}/discount`), { code });

      for (const code of ["FIVEOFF", "TENTHMIN"]) {
        const refusedCode = await apply(code);
        expect(refusedCode.status).toBe(422);
        expect(refusedCode.json.codeResult.reason).toMatchObject({ code: "wrong_currency", currency: "USD" });
      }
      expect((await apply("TENTH")).json).toMatchObject({ totalMinor: 2700 });
    });

    it("keeps a below-minimum code, since the shopper can fix it", async () => {
      const min = p3.price_cents + 10_000;
      await mkDiscount({
        code: "BIGSPEND", title: "Min spend", type: "fixed", value_minor: 500,
        minimum_subtotal_minor: min,
      });
      const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);

      const r = await client.post(cart(`/${c.json.token}/discount`), { code: "BIGSPEND" });
      expect(r.json.codeResult.reason.code).toBe("below_minimum");
      // Tells them how far off they are, not just that something is wrong.
      expect(r.json.codeResult.reason.minimumSubtotalMinor).toBe(min);
      expect(r.json.codeResult.reason.subtotalMinor).toBe(p3.price_cents);
      expect(r.json.discountCodes).toContain("BIGSPEND");
    });

    it("refuses to stack unless both discounts opt in", async () => {
      const a = await mkDiscount({
        code: "STACKA", title: "A", type: "percentage", percentage_bps: 1000,
      });
      const b = await mkDiscount({ code: "STACKB", title: "B", type: "fixed", value_minor: 100 });

      const c = await client.post(cart(), { productId: p3.id, quantity: 2 });
      await trackCart(cleanup, c.json.token);
      await client.post(cart(`/${c.json.token}/discount`), { code: "STACKA" });

      let r = await client.post(cart(`/${c.json.token}/discount`), { code: "STACKB" });
      expect(r.json.codeResult.reason.code).toBe("does_not_combine");

      // One-sided permission must not be enough.
      await sql`update discounts set combines_with_order = true where id = ${a.id}`;
      r = await client.post(cart(`/${c.json.token}/discount`), { code: "STACKB" });
      expect(r.json.codeResult.reason.code).toBe("does_not_combine");

      await sql`update discounts set combines_with_order = true where id = ${b.id}`;
      r = await client.post(cart(`/${c.json.token}/discount`), { code: "STACKB" });
      expect(r.json.codeResult.applied).toBe(true);
      expect(r.json.discounts).toHaveLength(2);
    });

    it("applies a product-scoped discount only to its own lines", async () => {
      await mkDiscount({
        code: "P1ONLY", title: "P1 only", type: "percentage", percentage_bps: 2000,
        applies_to_scope: "products", applies_to_ids: sql.json([p3.id]) as any,
      });
      const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);
      await client.patch(cart(`/${c.json.token}`), { add: { productId: p2.id, quantity: 1 } });

      const r = await client.post(cart(`/${c.json.token}/discount`), { code: "P1ONLY" });
      expect(r.json.discount.amountMinor).toBe(Math.floor((p3.price_cents * 2000 + 5000) / 10000));
    });

    /** D95: a rule-based collection has no list of products, so its discounts never applied. */
    it("applies a discount to what a collection holds now, picked by hand or by rules", async () => {
      const collection = async (handle: string, type: string, rules: unknown[] = []) => {
        const [c] = await sql`insert into collections (site_id, title, handle, type, rules)
          values (${site.id}, ${handle}, ${handle}, ${type}, ${sql.json(rules as any)}) returning id`;
        return c.id as number;
      };
      const picked = await collection("picked", "manual");
      await sql`insert into collection_products (collection_id, product_id, position) values (${picked}, ${p2.id}, 0)`;
      const dear = await collection("dear", "automated", [{ field: "price", op: "gt", value: "3000" }]);
      const broken = await collection("broken", "automated", [{ field: "price", op: "contains", value: "x" }]);

      const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);
      await client.patch(cart(`/${c.json.token}`), { add: { productId: p2.id, quantity: 1 } });
      const tenOff = async (code: string, ids: number[]) => {
        await mkDiscount({
          code, title: code, type: "percentage", percentage_bps: 1000,
          applies_to_scope: "collections", applies_to_ids: sql.json(ids) as any,
        });
        await sql`update carts set discount_codes = ${sql.json([code])} where token = ${c.json.token}`;
        return (await client.get(cart(`/${c.json.token}`))).json.discount.amountMinor;
      };
      expect(await tenOff("CPICKED", [picked])).toBe(190);
      expect(await tenOff("CDEAR", [dear])).toBe(380);
      /** In both, and off each line once. */
      expect(await tenOff("CBOTH", [picked, dear])).toBe(570);
      /** Rules nobody can apply hold nothing, never everything. */
      expect(await tenOff("CBROKEN", [broken])).toBe(0);

      /** It follows the rule: priced below it, the product is out. */
      await sql`update carts set discount_codes = ${sql.json(["CDEAR"])} where token = ${c.json.token}`;
      await sql`update products set price_cents = 2900 where id = ${p3.id}`;
      try {
        expect((await client.get(cart(`/${c.json.token}`))).json.discount.amountMinor).toBe(0);
      } finally {
        await sql`update products set price_cents = ${p3.price_cents} where id = ${p3.id}`;
      }
    });

    it("keeps an in-stock discount for the shopper whose own checkout holds the last one", async () => {
      const [product] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock, enabled)
        values (${site.id}, 'Last Lamp', 'last-lamp', 4000, 'USD', 0, true) returning id`;
      const [variant] = await sql`insert into variants (product_id, title, option_values, price_minor, requires_shipping, inventory_policy)
        values (${product.id}, 'Brass', '{"Finish":"Brass"}'::jsonb, 4000, false, 'deny') returning id`;
      cleanup.variantIds.push(variant.id);
      await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
        values (${variant.id}, ${locationId}, 1, 'pricing seed', 'system')`;
      const [inStock] = await sql`insert into collections (site_id, title, handle, type, rules)
        values (${site.id}, 'In stock', 'in-stock', 'automated', ${sql.json([{ field: "stock", op: "gt", value: "0" }, { field: "title", op: "eq", value: "Last Lamp" }])}) returning id`;
      await mkDiscount({
        code: "LASTONE", title: "Last one", type: "percentage", percentage_bps: 1000,
        applies_to_scope: "collections", applies_to_ids: sql.json([inStock.id]) as any,
      });
      const c = await client.post(cart(), { productId: product.id, variantId: variant.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);
      await client.patch(cart(`/${c.json.token}`), { email: `last-${Date.now()}@example.com` });
      await client.post(cart(`/${c.json.token}/discount`), { code: "LASTONE" });

      for (const attempt of ["first", "again, holding it"]) {
        const session = await client.post(checkout("/session"), { cartToken: c.json.token, rail: "x402" });
        expect(session.status, `${attempt}: ${JSON.stringify(session.json)}`).toBe(201);
        expect(session.json.discountMinor, attempt).toBe(400);
      }
      expect((await client.get(cart(`/${c.json.token}`))).json.discount.amountMinor).toBe(400);
    });

    it("applies an automatic discount with nothing typed", async () => {
      const auto = await mkDiscount({
        code: null, title: "Auto sale", type: "percentage", percentage_bps: 500,
      });
      try {
        const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
        await trackCart(cleanup, c.json.token);

        const g = await client.get(cart(`/${c.json.token}`));
        expect(g.json.discount.state).toBe("calculated");
        expect(g.json.discounts[0].code).toBeNull();
      } finally {
        await sql`delete from discounts where id = ${auto.id}`;
      }
    });

    /** D94: the merchant says what each discount does to a membership that renews. */
    it("does to a renewing membership what the merchant chose, and says what later payments are", async () => {
      const [tier] = await sql`insert into membership_tiers (site_id, name, handle)
        values (${site.id}, 'Club', 'club') returning id`;
      await sql`update products set grants_tier_id = ${tier.id}, grants_renewal_interval = 'month' where id = ${p3.id}`;
      const codes = [
        ["CLUBNO", 1000, "none", "not_on_renewing", 3800, 3800],
        ["CLUBONCE", 1000, "first", null, 3420, 3800],
        ["CLUBEVER", 1000, "every", null, 3420, 3420],
        // A free start is a sale (D114); never paying at all is not.
        ["CLUBFREE", 10000, "first", null, 0, 3800],
        ["CLUBNEVER", 10000, "every", "renewing_not_free", 3800, 3800],
      ] as const;
      try {
        for (const [code, bps, choice, refusal, first, later] of codes) {
          await mkDiscount({ code, title: code, type: "percentage", percentage_bps: bps, renewing_memberships: choice });
          const res = await client.post(cart(), { productId: p3.id, quantity: 1 });
          await trackCart(cleanup, res.json.token);
          const coded = await client.post(cart(`/${res.json.token}/discount`), { code });
          expect(coded.json.totalMinor, code).toBe(first);
          expect(coded.json.renewal, code).toEqual({ interval: "month", amountMinor: later });
          if (refusal) expect(JSON.stringify(coded.json), code).toContain(refusal);
        }
        const plain = await client.post(cart(), { productId: p2.id, quantity: 1 });
        await trackCart(cleanup, plain.json.token);
        expect(plain.json.renewal).toBeNull();
      } finally {
        await sql`update products set grants_tier_id = null, grants_renewal_interval = 'none' where id = ${p3.id}`;
      }
    });

    it("makes shipping free without touching the subtotal", async () => {
      await mkDiscount({ code: "FREESHIP", title: "Free shipping", type: "free_shipping" });
      const { token, rates } = await shippableCart(1);
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });

      const r = await client.post(cart(`/${token}/discount`), { code: "FREESHIP" });
      expect(r.json.discount.amountMinor).toBe(0);
      expect(r.json.shipping.amountMinor).toBe(0);
      // The chosen service is still named, so the merchant's record is intact.
      expect(r.json.shipping.note).toMatch(/Standard/);
      expect(r.json.totalMinor).toBe(2000);
    });
  });

  describe("metering base (D36)", () => {
    it("meters net sales — excluding tax and shipping, net of discounts", async () => {
      await sql`delete from tax_settings where site_id = ${site.id}`;
      await mkDiscount({ code: "METER10", title: "10% off", type: "percentage", percentage_bps: 1000 });

      const { token, rates } = await shippableCart(2); // subtotal 4000
      await client.patch(cart(`/${token}`), {
        shippingRateId: rates.rates.find((r: any) => r.name === "Standard").id,
      });
      await client.post(cart(`/${token}/discount`), { code: "METER10" });

      const g = await client.get(cart(`/${token}`));
      const discount = g.json.discount.amountMinor;
      expect(discount).toBe(400);

      const session = await client.post(checkout("/session"), { cartToken: token, rail: "x402" });
      expect(session.status).toBe(201);
      cleanup.checkoutSessionIds.push(session.json.id);

      const done = await client.post(checkout(`/session/${session.json.id}/complete`), {
        paymentReference: `0xmeter${Date.now().toString(16)}`,
      });
      await trackOrderCascade(cleanup, done.json.orderId);

      const [order] = await sql`select amount_cents from orders where id = ${done.json.orderId}`;
      const usage = await sql`select * from usage_records where order_id = ${done.json.orderId}`;

      // Charged 4000 - 400 + 800 shipping = 4400.
      expect(order.amount_cents).toBe(4400);
      // Metered 4000 - 400 = 3600. docs/PRICING.md §4.1 excludes shipping.
      expect(usage[0].amount_minor).toBe(3600);
      // The assertion that would have caught the original bug: these differ.
      expect(usage[0].amount_minor).not.toBe(order.amount_cents);
    });

    it("records the redemption once, even on a retried completion", async () => {
      const d = await mkDiscount({
        code: "ONCE5", title: "5% off", type: "percentage", percentage_bps: 500,
      });
      const c = await client.post(cart(), { productId: p3.id, quantity: 1 });
      await trackCart(cleanup, c.json.token);
      await client.post(cart(`/${c.json.token}/discount`), { code: "ONCE5" });

      const session = await client.post(checkout("/session"), {
        cartToken: c.json.token,
        rail: "x402",
      });
      cleanup.checkoutSessionIds.push(session.json.id);

      const tx = `0xonce${Date.now().toString(16)}`;
      const done = await client.post(checkout(`/session/${session.json.id}/complete`), {
        paymentReference: tx,
      });
      await trackOrderCascade(cleanup, done.json.orderId);
      await client.post(checkout(`/session/${session.json.id}/complete`), { paymentReference: tx });

      const [count] = await sql`select count(*)::int c from discount_redemptions
        where discount_id = ${d.id}`;
      expect(count.c).toBe(1);

    });
  });
});
