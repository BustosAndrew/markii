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
    expect(refund.licenceKeysReturned).toBe(2);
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
