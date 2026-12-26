import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, refused, signUpMerchant, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * An add-on is a product that was sold (§18.4), not only a price on another
 * product's line.
 *
 * Charging it was tested and delivering it was not: a shopper who ticked "Add
 * the ebook" paid for it and received no file, no licence key and no membership,
 * its stock never moved, and its money was metered in the wrong fee class.
 */
describe("what an add-on delivers", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  const assetIds: number[] = [];

  let slug: string;
  let siteId: number;
  let shirt: any;
  let ebook: any;
  let club: any;
  let tierId: number;

  const setAddOns = (list: { productId: number; mandatory: boolean }[]) =>
    sql`update products set add_ons = ${sql.json(list)} where id = ${shirt.id}`;
  const stockOf = async (id: number) => (await sql`select stock from products where id = ${id}`)[0].stock;

  async function fill(client: Client, quantity: number, addOnIds: number[]) {
    const cart = await client.post(`/_sites/${slug}/api/cart`, { productId: shirt.id, quantity, addOnIds });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    return cart.json;
  }

  async function buy(client: Client, quantity: number, addOnIds: number[]) {
    const cart = await fill(client, quantity, addOnIds);
    const session = await client.post(`/_sites/${slug}/api/checkout/session`, { cartToken: cart.token, rail: "x402" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);
    const paid = await client.post(`/_sites/${slug}/api/checkout/session/${session.json.id}/complete`, {
      paymentReference: `0xaddon${Date.now().toString(16)}${Math.floor(Math.random() * 1e6).toString(16)}`,
    });
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    await trackOrderCascade(cleanup, paid.json.orderId);
    return paid.json;
  }

  async function refundAll(orderId: number, quantity: number) {
    const [line] = await sql`select id from order_lines where order_id = ${orderId}`;
    const res = await merchant.invoke("orders.refund", {
      orderId,
      reason: "requested_by_customer",
      lines: [{ orderLineId: line.id, quantity }],
    });
    expect(refused(res), JSON.stringify(res.json)).toBe(false);
    return res.json.result;
  }

  const meter = async (orderId: number, type: string) =>
    Object.fromEntries(
      (await sql`select product_class, amount_minor from usage_records where order_id = ${orderId} and type = ${type}`).map((r) => [
        r.product_class,
        Number(r.amount_minor),
      ]),
    );

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "add-ons");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "add-ons", { orgId });
    slug = store.slug;
    siteId = store.site.id;
    [shirt, ebook, club] = store.products;

    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(512).fill(65)], { type: "application/zip" }), "guide.zip");
    form.set("siteId", String(siteId));
    const asset = await merchant.postForm("/api/digital-assets", form);
    expect(asset.status, JSON.stringify(asset.json)).toBe(201);
    assetIds.push(asset.json.id);
    expect((await merchant.invoke("delivery.attachAsset", { productId: ebook.id, assetId: asset.json.id })).status).toBe(200);
    const keys = await merchant.invoke("delivery.addLicenceKeys", { productId: ebook.id, keys: ["ADDON-1", "ADDON-2", "ADDON-3"] });
    expect(keys.json.result.added).toBe(3);

    const tier = await merchant.invoke("memberships.createTier", { siteId, name: "Club" });
    tierId = tier.json.result.id;
    await sql`update products set grants_tier_id = ${tierId}, grants_duration_days = 30 where id = ${club.id}`;
  }, 120_000);

  afterAll(async () => {
    for (const id of assetIds) await sql`delete from digital_assets where id = ${id}`;
    await cleanup.run();
  });

  it("delivers the file and a key per unit, meters it as digital, and takes it all back on a refund", async () => {
    await setAddOns([{ productId: ebook.id, mandatory: false }]);
    const before = { shirt: await stockOf(shirt.id), ebook: await stockOf(ebook.id) };

    const paid = await buy(shopper, 2, [ebook.id]);
    expect(paid.delivery.downloads.map((d: any) => d.fileName)).toEqual(["guide.zip"]);
    expect(paid.delivery.licenceKeys).toHaveLength(2);

    // $14 × 2 of shirt, $19 × 2 of ebook: two classes, two thresholds.
    expect(await meter(paid.orderId, "sale")).toEqual({ physical: 2800, digital: 3800 });
    expect(await stockOf(shirt.id)).toBe(before.shirt - 2);
    expect(await stockOf(ebook.id)).toBe(before.ebook - 2);

    const refund = await refundAll(paid.orderId, 2);
    expect(refund.licenceKeyIdsTakenBack).toHaveLength(2);
    const live = await sql`select count(*)::int n from download_grants where order_id = ${paid.orderId} and revoked_at is null`;
    expect(live[0].n).toBe(0);
    expect(await meter(paid.orderId, "refund")).toEqual({ physical: -2800, digital: -3800 });
    expect(await stockOf(shirt.id)).toBe(before.shirt);
    expect(await stockOf(ebook.id)).toBe(before.ebook);
    for (const u of await sql`select id from usage_records where order_id = ${paid.orderId}`) cleanup.usageRecordIds.push(u.id);
  }, 120_000);

  it("delivers a required add-on to an agent paying with USDC in one request", async () => {
    await setAddOns([{ productId: ebook.id, mandatory: true }]);
    const res = await fetch(`${BASE_URL}/_sites/${slug}/api/checkout`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-payment": Buffer.from(JSON.stringify({ txHash: `0xagentaddon${Date.now().toString(16)}`, from: "0xagent" })).toString("base64"),
      },
      body: JSON.stringify({ productId: shirt.id, quantity: 1 }),
    }).then((r) => r.json());
    expect(res.success, JSON.stringify(res)).toBe(true);
    await trackOrderCascade(cleanup, res.order.id);
    const grants = await sql`select 1 from download_grants where order_id = ${res.order.id} and revoked_at is null`;
    expect(grants).toHaveLength(1);
  }, 120_000);

  it("grants a membership sold as an add-on, and ends it with the refund", async () => {
    await setAddOns([{ productId: club.id, mandatory: false }]);
    const stamp = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
    const account = { email: `test-shopper-addon-${stamp}@markii.shop`, password: `Sh!${stamp}bB9` };
    const made = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
        authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...account, email_confirm: true, app_metadata: { user_kind: "customer" } }),
    });
    expect(made.ok).toBe(true);
    cleanup.shopperEmails.push(account.email);
    const member = new Client();
    expect((await member.post(`/_sites/${slug}/api/auth/sign-in`, account)).status).toBeLessThan(400);

    const paid = await buy(member, 1, [club.id]);
    const row = async () =>
      (await sql`select m.* from customer_memberships m join customers c on c.id = m.customer_id
        where c.site_id = ${siteId} and c.email = ${account.email} and m.tier_id = ${tierId}`)[0];
    expect((await row())?.order_id).toBe(paid.orderId);
    expect((await row()).revoked_at).toBeNull();

    await refundAll(paid.orderId, 1);
    expect((await row()).revoked_at).not.toBeNull();
    for (const u of await sql`select id from usage_records where order_id = ${paid.orderId}`) cleanup.usageRecordIds.push(u.id);
  }, 120_000);

  describe("that comes in options", () => {
    let mug: any;
    let small: number;
    let large: number;

    const free = async (id: number) =>
      Number(
        (await sql`select coalesce(sum(available_delta - committed_delta), 0) n from inventory_ledger where variant_id = ${id}`)[0].n,
      );
    const choose = (token: string, lineId: number, addOnVariantIds: number[]) =>
      shopper.patch(`/_sites/${slug}/api/cart/${token}`, { setAddOns: { lineId, addOnIds: [], addOnVariantIds } });

    beforeAll(async () => {
      [mug] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock, enabled)
        values (${siteId}, 'Mug', 'mug', 100, 'USD', 0, true) returning *`;
      const set = await merchant.invoke("catalog.setProductOptions", {
        productId: mug.id,
        options: [{ name: "Size", position: 0, values: ["S", "L"] }],
        defaultPriceMinor: 500,
      });
      expect(set.status, JSON.stringify(set.json)).toBe(200);
      const rows = await sql`select id from variants where product_id = ${mug.id} order by position, id`;
      [small, large] = rows.map((r) => r.id);
      cleanup.variantIds.push(small, large);
      // Digital, so no shipping zone is needed; the shipping test turns it on.
      await sql`update variants set requires_shipping = false where product_id = ${mug.id}`;
      await sql`update variants set price_minor = 900 where id = ${large}`;
      const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Shelf', true) returning id`;
      cleanup.locationIds.push(loc.id);
      for (const id of [small, large]) {
        await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
          values (${id}, ${loc.id}, 4, 'test seed', 'system')`;
      }
      // A key only the large one comes with.
      const keys = await merchant.invoke("delivery.addLicenceKeys", { productId: mug.id, variantId: large, keys: ["LARGE-1", "LARGE-2"] });
      expect(keys.status, JSON.stringify(keys.json)).toBe(200);
    }, 120_000);

    it("blocks checkout until one is picked, then sells, delivers and restocks that one", async () => {
      await setAddOns([{ productId: mug.id, mandatory: true }]);
      const cart = await fill(shopper, 2, []);
      const [line] = cart.lines;
      expect(line.issues).toEqual([{ code: "add_on_option", addOnId: mug.id }]);
      expect(line.addOns[0]).toMatchObject({ variantId: null, unitPriceMinor: 500 });
      expect(line.addOns[0].variants.map((v: any) => [v.id, v.title, v.priceMinor, v.sellable])).toEqual([
        [small, "S", 500, true],
        [large, "L", 900, true],
      ]);
      const early = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: cart.token, rail: "x402" });
      expect(early.status, JSON.stringify(early.json)).toBe(409);

      const picked = await choose(cart.token, line.id, [large]);
      expect(picked.status, JSON.stringify(picked.json)).toBe(200);
      expect(picked.json.issues).toEqual([]);
      expect(picked.json.lines[0]).toMatchObject({
        lineTotalMinor: 2 * (1400 + 900),
        addOns: [{ variantId: large, name: "Mug — L", unitPriceMinor: 900 }],
      });

      const session = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: cart.token, rail: "x402" });
      expect(session.status, JSON.stringify(session.json)).toBe(201);
      cleanup.checkoutSessionIds.push(session.json.id);
      // Held while the shopper pays, so nobody else can buy it.
      expect(await free(large)).toBe(2);
      const paid = await shopper.post(`/_sites/${slug}/api/checkout/session/${session.json.id}/complete`, {
        paymentReference: `0xoption${Date.now().toString(16)}`,
      });
      expect(paid.status, JSON.stringify(paid.json)).toBe(200);
      await trackOrderCascade(cleanup, paid.json.orderId);
      expect([await free(small), await free(large)]).toEqual([4, 2]);
      expect(paid.json.delivery.licenceKeys.map((k: any) => k.key).sort()).toEqual(["LARGE-1", "LARGE-2"]);

      await refundAll(paid.json.orderId, 2);
      expect([await free(small), await free(large)]).toEqual([4, 4]);
      for (const u of await sql`select id from usage_records where order_id = ${paid.json.orderId}`) cleanup.usageRecordIds.push(u.id);
    }, 120_000);

    it("keeps two options as two lines, and refuses more than an option has left", async () => {
      await setAddOns([{ productId: mug.id, mandatory: false }]);
      const cart = await fill(shopper, 1, []);
      expect(cart.lines[0].issues).toEqual([]);
      const add = (addOnVariantIds: number[], quantity = 1) =>
        shopper.patch(`/_sites/${slug}/api/cart/${cart.token}`, { add: { productId: shirt.id, quantity, addOnVariantIds } });
      await add([small]);
      const two = await add([large], 5);
      expect(two.json.lines.map((l: any) => l.addOns.map((a: any) => a.name)).sort()).toEqual([[], ["Mug — L"], ["Mug — S"]]);
      expect(two.json.issues).toEqual([{ code: "insufficient_stock", available: 4, requested: 5, addOnId: mug.id }]);
    }, 120_000);

    it("counts toward shipping when the option chosen has to be sent", async () => {
      await setAddOns([{ productId: mug.id, mandatory: true }]);
      const cart = await fill(shopper, 1, []);
      expect((await choose(cart.token, cart.lines[0].id, [small])).json.shippingState).toBe("not_required");
      await sql`update variants set requires_shipping = true where id = ${small}`;
      try {
        const now = await shopper.get(`/_sites/${slug}/api/cart/${cart.token}`);
        expect(now.json.shippingState).toBe("not_configured");
      } finally {
        await sql`update variants set requires_shipping = false where id = ${small}`;
      }
    }, 120_000);

    it("lists the options on the page and the read API, and never guesses for an agent", async () => {
      await setAddOns([{ productId: mug.id, mandatory: true }]);
      const page = await shopper.getRaw(`/_sites/${slug}/p/${shirt.slug}`);
      expect(page.text.replace(/<!-- -->/g, "")).toContain("(+$5.00 – $9.00)");
      expect(page.text).toContain('aria-label="Mug"');
      const read = await shopper.get(`/_sites/${slug}/api/products/${shirt.slug}`);
      expect(read.json.requiredAddOns).toMatchObject([{ productId: mug.id, priceMinor: 500, priceMaxMinor: 900, variants: [{ id: small }, { id: large }] }]);

      const body = { productId: shirt.id, quantity: 1 };
      const asked = await shopper.post(`/_sites/${slug}/api/checkout`, body);
      expect(asked.status, JSON.stringify(asked.json)).toBe(409);
      expect(asked.json.addOns[0].variants.map((v: any) => v.id)).toEqual([small, large]);
      expect((await shopper.post(`/_sites/${slug}/api/checkout`, { ...body, addOnVariantIds: [999_999_999] })).status).toBe(409);

      const chosen = { ...body, addOnVariantIds: [large] };
      const quote = await shopper.post(`/_sites/${slug}/api/checkout`, chosen);
      expect(quote.status, JSON.stringify(quote.json)).toBe(402);
      expect(quote.json.quote).toMatchObject({ totalMinor: 2300, addOns: [{ variantId: large, name: "Mug — L" }] });
      const before = await free(large);
      const paid = await fetch(`${BASE_URL}/_sites/${slug}/api/checkout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-payment": Buffer.from(JSON.stringify({ txHash: `0xagentoption${Date.now().toString(16)}`, from: "0xagent" })).toString("base64"),
        },
        body: JSON.stringify(chosen),
      }).then((r) => r.json());
      expect(paid.success, JSON.stringify(paid)).toBe(true);
      await trackOrderCascade(cleanup, paid.order.id);
      expect(await free(large)).toBe(before - 1);
    }, 120_000);
  });

  it("never sells a renewing membership as an add-on, required or not", async () => {
    // Charged once, it would never have renewed.
    await sql`update products set grants_renewal_interval = 'month' where id = ${club.id}`;
    try {
      for (const mandatory of [true, false]) {
        await setAddOns([{ productId: club.id, mandatory }]);
        const cart = await fill(new Client(), 1, [club.id]);
        expect(cart.lines[0]).toMatchObject({ addOns: [], optionalAddOns: [], lineTotalMinor: 1400 });
        const read = await shopper.get(`/_sites/${slug}/api/products/${shirt.slug}`);
        expect(read.json).toMatchObject({ requiredAddOns: [], optionalAddOns: [] });
      }
    } finally {
      await sql`update products set grants_renewal_interval = 'none' where id = ${club.id}`;
    }
  }, 120_000);

  it("stops offering a sold-out add-on, and refuses a checkout that needs one", async () => {
    await setAddOns([{ productId: ebook.id, mandatory: false }]);
    const chosen = await fill(shopper, 2, [ebook.id]);
    expect(chosen.issues).toEqual([]);
    const [{ stock }] = await sql`select stock from products where id = ${ebook.id}`;
    try {
      await sql`update products set stock = 1 where id = ${ebook.id}`;
      // Two shirts need two ebooks. The one already ticked stays listed, so it can be unticked.
      const short = await shopper.get(`/_sites/${slug}/api/cart/${chosen.token}`);
      expect(short.json.lines[0].issues).toEqual([{ code: "insufficient_stock", available: 1, requested: 2, addOnId: ebook.id }]);
      expect(short.json.lines[0].optionalAddOns).toHaveLength(1);
      const session = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: chosen.token, rail: "x402" });
      expect(session.status, JSON.stringify(session.json)).toBe(409);

      await sql`update products set stock = 0 where id = ${ebook.id}`;
      expect((await shopper.get(`/_sites/${slug}/api/products/${shirt.slug}`)).json.optionalAddOns).toEqual([]);
      expect((await fill(new Client(), 1, [])).lines[0].optionalAddOns).toEqual([]);

      // Required and gone: an agent is told before it pays.
      await setAddOns([{ productId: ebook.id, mandatory: true }]);
      const agent = await shopper.post(`/_sites/${slug}/api/checkout`, { productId: shirt.id, quantity: 1 });
      expect(agent.status, JSON.stringify(agent.json)).toBe(409);
      expect(agent.json.error).toContain(ebook.name);
      expect(agent.json.accepts).toBeUndefined();
    } finally {
      await sql`update products set stock = ${stock} where id = ${ebook.id}`;
    }
  }, 120_000);
});
