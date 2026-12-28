import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Cleanup,
  Client,
  createTestStore,
  refused,
  signUpMerchant,
  sql,
  trackCart,
  trackOrderCascade,
} from "./helpers";

/**
 * Order operations (§18.7): itemisation, refunds, restocking, metering,
 * cancellation, manual fulfillment, and the timeline.
 *
 * The arithmetic is unit-tested in `lib/commerce/{allocation,refunds}.test.ts`.
 * What only a real request against a real database can show is the wiring: that
 * a refund's usage record carries the **net sales** base rather than the amount
 * returned, that restocked units reach the ledger at the right location, and
 * that the same refund submitted twice does not meter twice.
 */
describe("order operations", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();

  let slug: string;
  let site: any;
  let p1: any;
  let locationId: number;
  let orgId: string;

  const cart = (p = "") => `/_sites/${slug}/api/cart${p}`;
  const checkout = (p = "") => `/_sites/${slug}/api/checkout${p}`;

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "orders");
    cleanup.merchantEmails.push(email);

    const me = await merchant.get("/api/me");
    orgId = me.json.org.id;

    const store = await createTestStore(cleanup, "orders", { orgId });
    slug = store.slug;
    site = store.site;
    [p1] = store.products;

    const [loc] = await sql`insert into locations (site_id, name, is_default)
      values (${site.id}, 'Test Location', true) returning *`;
    locationId = loc.id;
    cleanup.locationIds.push(loc.id);

    const [zone] = await sql`insert into shipping_zones (site_id, name, countries)
      values (${site.id}, 'US', '["US"]'::jsonb) returning id`;
    cleanup.shippingZoneIds.push(zone.id);
    await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor) values (${zone.id}, 'Post', 'flat', 'USD', 0)`;
  });

  afterAll(async () => {
    await cleanup.run();
  });

  /** A variant with a known ledger balance, so stock movement is observable. Nothing to ship unless `ships`. */
  async function makeVariant(label: string, units: number, priceMinor = 2000, ships = false) {
    const [v] = await sql`insert into variants (product_id, title, option_values, price_minor,
      weight_grams, requires_shipping, inventory_policy)
      values (${p1.id}, ${label}, ${sql.json({ Test: label })}, ${priceMinor}, 100,
              ${ships}, 'deny') returning *`;
    cleanup.variantIds.push(v.id);
    await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
      values (${v.id}, ${locationId}, ${units}, 'test seed', 'system')`;
    return v;
  }

  /** Buys `quantity` of a variant end to end and returns the completed order id. */
  async function buy(variantId: number, quantity: number) {
    const c = await shopper.post(cart(), { productId: p1.id, variantId, quantity });
    await trackCart(cleanup, c.json.token);
    if (c.json.shippingState !== "not_required") {
      const address = { name: "Ada Lovelace", line1: "1 Test St", city: "Denver", province: "CO", country: "US" };
      const { json } = await shopper.post(cart(`/${c.json.token}/shipping-rates`), { address, save: true });
      await shopper.patch(cart(`/${c.json.token}`), { shippingRateId: json.rates[0].id });
    }

    const session = await shopper.post(checkout("/session"), {
      cartToken: c.json.token,
      rail: "x402",
    });
    expect(session.status).toBe(201);

    cleanup.checkoutSessionIds.push(session.json.id);

    const paid = await shopper.post(checkout(`/session/${session.json.id}/complete`), {
      paymentReference: `0xtest${Date.now().toString(16)}${Math.floor(Math.random() * 1e6).toString(16)}`,
    });
    expect(paid.status).toBe(200);

    const orderId: number = paid.json.orderId;
    await trackOrderCascade(cleanup, orderId);
    return orderId;
  }

  async function levelOf(variantId: number) {
    const [row] = await sql`select coalesce(sum(available_delta), 0)::int as available
      from inventory_ledger where variant_id = ${variantId}`;
    return row.available as number;
  }

  it("itemises a completed order and splits its money", async () => {
    const v = await makeVariant("itemise", 5);
    const orderId = await buy(v.id, 2);

    const detail = await merchant.get(`/api/orders/${orderId}`);
    expect(detail.status).toBe(200);
    expect(detail.json.itemised).toBe(true);
    expect(detail.json.lines).toHaveLength(1);

    // The buyer, when the order knows one. This checkout is a guest's, and
    // `null` is the honest answer — `email` still carries who to contact.
    expect(detail.json).toHaveProperty("customer");
    expect(detail.json.customer).toBeNull();
    expect(detail.json.customerId).toBeNull();

    const [line] = detail.json.lines;
    expect(line.quantity).toBe(2);
    expect(line.quantityRefundable).toBe(2);
    expect(line.variantId).toBe(v.id);
    // The stock's actual origin, so a restock returns it where it came from.
    expect(line.locationId).toBe(locationId);

    // Lines sum to the order's own subtotal — the property that makes refunds
    // return the right money.
    const summed = detail.json.lines.reduce((s: number, l: any) => s + l.subtotalMinor, 0);
    expect(summed).toBe(detail.json.totals.subtotalMinor);
    expect(detail.json.totals.refundableMinor).toBe(detail.json.totals.totalMinor);

    expect(detail.json.financialStatus).toBe("paid");
    // This one has nothing to ship (D92); the fulfilment tests below buy one that does.
    expect(detail.json.fulfillmentStatus).toBe("not_required");
    expect(detail.json.timeline.some((e: any) => e.type === "placed")).toBe(true);
  });

  it("refunds part of a line, restocks it, and meters net sales", async () => {
    const v = await makeVariant("partial", 5, 2500);
    const orderId = await buy(v.id, 3);

    const before = await levelOf(v.id);
    const detail = await merchant.get(`/api/orders/${orderId}`);
    const lineId = detail.json.lines[0].id;

    const r = await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: lineId, quantity: 1 }],
      reason: "requested_by_customer",
    });
    expect(r.status).toBeLessThan(400);
    expect(r.json.ok).toBe(true);
    expect(r.json.result.amountMinor).toBe(2500);
    // No tax and no shipping on this rail, so the two bases coincide here — the
    // divergent case is covered below.
    expect(r.json.result.netSalesMinor).toBe(2500);
    // Stated plainly: Markii wrote this down, it did not move money.
    expect(r.json.result.moneyMoved).toBe(false);

    expect(await levelOf(v.id)).toBe(before + 1);

    const [usage] = await sql`select * from usage_records
      where order_id = ${orderId} and type = 'refund'`;
    expect(usage.amount_minor).toBe(-2500);
    // Keyed by class as well as refund (D39): physical and digital are two
    // genuine metering events, and one key would swallow the second.
    expect(usage.dedupe_key).toBe(`refund:${r.json.result.refundId}:physical`);
    expect(usage.product_class).toBe("physical");

    const after = await merchant.get(`/api/orders/${orderId}`);
    expect(after.json.financialStatus).toBe("partially_refunded");
    expect(after.json.lines[0].quantityRefundable).toBe(2);
    expect(after.json.totals.refundableMinor).toBe(5000);
    expect(after.json.refunds).toHaveLength(1);
    expect(after.json.refunds[0].moneyMovedByMarkii).toBe(false);
  });

  it("meters a digital sale against the digital threshold, not the physical one", async () => {
    /**
     * D39: physical and digital bill at different rates against separate
     * thresholds, so the class has to be right in the ledger at write time —
     * it is what decides which threshold a merchant's money counts against, and
     * the ledger is deliberately immutable afterwards.
     */
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle)
      values (${site.id}, 'Test Tier', ${`tier-${Date.now()}`}) returning *`;
    const [digitalProduct] = await sql`insert into products
      (site_id, name, slug, price_cents, currency, stock, enabled, grants_tier_id)
      values (${site.id}, 'Membership', ${`membership-${Date.now()}`}, 3000, 'USD', 99, true,
              ${tier.id}) returning *`;

    const c = await shopper.post(cart(), { productId: digitalProduct.id, quantity: 2 });
    await trackCart(cleanup, c.json.token);
    const session = await shopper.post(checkout("/session"), {
      cartToken: c.json.token,
      rail: "x402",
      email: "digital@example.com",
    });
    cleanup.checkoutSessionIds.push(session.json.id);
    const paid = await shopper.post(checkout(`/session/${session.json.id}/complete`), {
      paymentReference: `0xdigital${Date.now().toString(16)}`,
    });
    expect(paid.status).toBe(200);
    await trackOrderCascade(cleanup, paid.json.orderId);

    const rows = await sql`select product_class, amount_minor, dedupe_key from usage_records
      where order_id = ${paid.json.orderId} and type = 'sale'`;

    // A membership-granting product is digital by definition (§18.9), and the
    // whole sale lands there — none of it on the physical meter.
    expect(rows).toHaveLength(1);
    expect(rows[0].product_class).toBe("digital");
    expect(rows[0].amount_minor).toBe(6000);
    expect(rows[0].dedupe_key).toBe(`sale:${paid.json.orderId}:digital`);

    await sql`delete from products where id = ${digitalProduct.id}`;
    await sql`delete from membership_tiers where id = ${tier.id}`;
  });

  it("keeps a discount on one product off everything else in the order", async () => {
    /**
     * Until 2026-12-23 a code for one product was spread over every line, so the
     * discounted item refunded for more than was paid for it, the full-price one
     * for less, and the discount was metered partly in the wrong fee class.
     */
    const shirt = await makeVariant("half-price", 5, 2000);
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle)
      values (${site.id}, 'Discount Tier', ${`tier-d-${Date.now()}`}) returning *`;
    const [club] = await sql`insert into products
      (site_id, name, slug, price_cents, currency, stock, enabled, grants_tier_id)
      values (${site.id}, 'Club', ${`club-${Date.now()}`}, 3000, 'USD', 99, true, ${tier.id}) returning *`;
    const code = `HALF${Date.now()}`;
    const [discount] = await sql`insert into discounts
      (site_id, code, title, type, currency, percentage_bps, applies_to_scope, applies_to_ids)
      values (${site.id}, ${code}, 'Half off', 'percentage', 'USD', 5000, 'products', ${sql.json([p1.id])}) returning id`;
    cleanup.discountIds.push(discount.id);

    const c = await shopper.post(cart(), { productId: p1.id, variantId: shirt.id, quantity: 1 });
    await trackCart(cleanup, c.json.token);
    await shopper.patch(cart(`/${c.json.token}`), { add: { productId: club.id, quantity: 1 } });
    const priced = await shopper.post(cart(`/${c.json.token}/discount`), { code });
    expect(priced.json.totalMinor, JSON.stringify(priced.json)).toBe(4000);

    const session = await shopper.post(checkout("/session"), { cartToken: c.json.token, rail: "x402", email: "club@example.com" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);
    const paid = await shopper.post(checkout(`/session/${session.json.id}/complete`), {
      paymentReference: `0xhalf${Date.now().toString(16)}`,
    });
    expect(paid.status).toBe(200);
    const { orderId } = paid.json;
    await trackOrderCascade(cleanup, orderId);

    const lines = await sql`select id, product_id, discount_minor, total_minor from order_lines
      where order_id = ${orderId} order by id`;
    expect(lines.map((l) => [l.product_id, l.discount_minor, l.total_minor])).toEqual([
      [p1.id, 1000, 1000],
      [club.id, 0, 3000],
    ]);
    const meter = async (type: string) =>
      Object.fromEntries(
        (await sql`select product_class, sum(amount_minor)::int n from usage_records
          where order_id = ${orderId} and type = ${type} group by 1`).map((r) => [r.product_class, r.n]),
      );
    expect(await meter("sale")).toEqual({ physical: 1000, digital: 3000 });

    // Each comes back for what was paid for it.
    for (const [i, amount] of [[0, 1000], [1, 3000]]) {
      const back = await merchant.invoke("orders.refund", { orderId, lines: [{ orderLineId: lines[i].id, quantity: 1 }] });
      expect(back.status, JSON.stringify(back.json)).toBe(200);
      const [row] = await sql`select amount_minor from refunds where order_id = ${orderId} order by id desc limit 1`;
      expect(row.amount_minor).toBe(amount);
    }
    expect(await meter("refund")).toEqual({ physical: -1000, digital: -3000 });

    await sql`delete from products where id = ${club.id}`;
    await sql`delete from membership_tiers where id = ${tier.id}`;
  }, 60_000);

  it("meters two partial refunds separately rather than dropping the second", async () => {
    // The regression the old `(orderId, type)` unique key would have caused:
    // the second refund's metering row silently discarded, permanently
    // over-metering the merchant by that amount.
    const v = await makeVariant("twice", 5, 1000);
    const orderId = await buy(v.id, 3);
    const detail = await merchant.get(`/api/orders/${orderId}`);
    const lineId = detail.json.lines[0].id;

    await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: lineId, quantity: 1 }],
    });
    await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: lineId, quantity: 1 }],
    });

    const rows = await sql`select amount_minor from usage_records
      where order_id = ${orderId} and type = 'refund'`;
    expect(rows).toHaveLength(2);
    expect(rows.reduce((s: number, r: any) => s + r.amount_minor, 0)).toBe(-2000);
  });

  it("refuses to refund more units than the line has left", async () => {
    const v = await makeVariant("overrefund", 5);
    const orderId = await buy(v.id, 1);
    const detail = await merchant.get(`/api/orders/${orderId}`);
    const lineId = detail.json.lines[0].id;

    await merchant.invoke("orders.refund", { orderId, lines: [{ orderLineId: lineId, quantity: 1 }] });
    const second = await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: lineId, quantity: 1 }],
    });
    expect(refused(second)).toBe(true);
  });

  it("does not restock when the merchant says not to", async () => {
    const v = await makeVariant("norestock", 5);
    const orderId = await buy(v.id, 2);
    const before = await levelOf(v.id);
    const detail = await merchant.get(`/api/orders/${orderId}`);

    await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: detail.json.lines[0].id, quantity: 1, restock: false }],
      reason: "item_unavailable",
    });

    // A damaged return is refunded but not resold.
    expect(await levelOf(v.id)).toBe(before);
  });

  it("refuses a processor-executed refund on x402, whose settlements are final", async () => {
    const v = await makeVariant("processor", 5);
    const orderId = await buy(v.id, 1);
    const detail = await merchant.get(`/api/orders/${orderId}`);

    const r = await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: detail.json.lines[0].id, quantity: 1 }],
      method: "processor",
    });
    expect(refused(r)).toBe(true);
    // On-chain settlement cannot be reversed by the recipient at all; the
    // refusal has to say so rather than read as a missing integration.
    expect(JSON.stringify(r.json)).toMatch(/final|irreversible|wallet/i);

    // And nothing was written — no half-recorded refund left behind.
    const rows = await sql`select id from refunds where order_id = ${orderId}`;
    expect(rows).toHaveLength(0);
  });

  /**
   * The guards on the card rail, which is where a processor refund actually
   * moves money. Each one decides whether Markii calls Stripe at all, so they
   * are tested against a real order and a real database rather than trusted.
   *
   * The orders are flipped to `provider = 'stripe'` directly: opening a genuine
   * card checkout needs a connected Connect account, and the branches under test
   * are precisely the ones that run when there is not one.
   */
  describe("processor refunds on the card rail", () => {
    /** Without Markii's own Stripe key, which CI does not have, that is the refusal and it comes first. */
    const refusal = (reason: RegExp) =>
      process.env.STRIPE_SECRET_KEY ? reason : /not available on this platform yet/i;

    async function stripeOrder(name: string, paymentReference: string | null) {
      const v = await makeVariant(name, 5);
      const orderId = await buy(v.id, 1);
      await sql`update orders set provider = 'stripe',
        payment_reference = ${paymentReference} where id = ${orderId}`;
      const detail = await merchant.get(`/api/orders/${orderId}`);
      return { orderId, lineId: detail.json.lines[0].id };
    }

    /** Nothing may be half-written when the rail refuses. */
    async function nothingRecorded(orderId: number) {
      const rows = await sql`select id from refunds where order_id = ${orderId}`;
      expect(rows).toHaveLength(0);
      const [order] = await sql`select refunded_minor, financial_status from orders
        where id = ${orderId}`;
      expect(order.refunded_minor).toBe(0);
      expect(order.financial_status).toBe("paid");
    }

    it("refuses when the order names no Stripe payment to reverse", async () => {
      const { orderId, lineId } = await stripeOrder("pr-noref", null);

      const r = await merchant.invoke("orders.refund", {
        orderId,
        lines: [{ orderLineId: lineId, quantity: 1 }],
        method: "processor",
      });
      expect(refused(r)).toBe(true);
      // There is no way to find the charge after the fact that is not a guess
      // about which payment to reverse.
      expect(JSON.stringify(r.json)).toMatch(refusal(/no Stripe payment/i));
      await nothingRecorded(orderId);
    });

    it("refuses when Markii is not connected to the merchant's Stripe account", async () => {
      const { orderId, lineId } = await stripeOrder("pr-nodisconnect", "pi_3NotConnected");

      const r = await merchant.invoke("orders.refund", {
        orderId,
        lines: [{ orderLineId: lineId, quantity: 1 }],
        method: "processor",
      });
      expect(refused(r)).toBe(true);
      // The charge is still refundable by the merchant in their own dashboard —
      // the refusal has to point there rather than read as a dead end.
      expect(JSON.stringify(r.json)).toMatch(refusal(/not connected|Settings/i));
      await nothingRecorded(orderId);
    });

    it("refuses a processorReference on the processor path instead of discarding it", async () => {
      const { orderId, lineId } = await stripeOrder("pr-ref", "pi_3WithReference");

      const r = await merchant.invoke("orders.refund", {
        orderId,
        lines: [{ orderLineId: lineId, quantity: 1 }],
        method: "processor",
        processorReference: "re_merchantIssuedThisThemselves",
      });
      expect(refused(r)).toBe(true);
      // Supplying one means "here is the refund I already made" — the manual
      // path. Accepting it here would overwrite it with Stripe's own id and
      // silently lose what the merchant typed.
      expect(JSON.stringify(r.json)).toMatch(/manual/i);
      await nothingRecorded(orderId);
    });

    it("still records a manual refund on a card order, and says Markii moved nothing", async () => {
      const { orderId, lineId } = await stripeOrder("pr-manual", "pi_3ManualPath");

      const r = await merchant.invoke("orders.refund", {
        orderId,
        lines: [{ orderLineId: lineId, quantity: 1 }],
        method: "manual",
        processorReference: "re_issuedInStripeDashboard",
      });
      expect(r.json.ok).toBe(true);
      // No refusal on the card rail ever blocks a merchant from recording a
      // refund they issued themselves.
      expect(r.json.result.moneyMoved).toBe(false);
      expect(r.json.result.method).toBe("manual");

      const detail = await merchant.get(`/api/orders/${orderId}`);
      expect(detail.json.refunds[0].moneyMovedByMarkii).toBe(false);
      expect(detail.json.refunds[0].processorReference).toBe("re_issuedInStripeDashboard");
    });
  });

  it("refuses to cancel a paid order, directing to a refund", async () => {
    const v = await makeVariant("cancelpaid", 5);
    const orderId = await buy(v.id, 1);

    const r = await merchant.invoke("orders.cancel", { orderId, reason: "changed mind" });
    expect(refused(r)).toBe(true);
    expect(JSON.stringify(r.json)).toMatch(/refund/i);
  });

  it("records a manual fulfillment and marks the order fulfilled", async () => {
    const v = await makeVariant("fulfil", 5, 2000, true);
    const orderId = await buy(v.id, 2);
    const detail = await merchant.get(`/api/orders/${orderId}`);

    const f = await merchant.invoke("orders.fulfill", {
      orderId,
      lines: [{ orderLineId: detail.json.lines[0].id, quantity: 2 }],
      carrier: "Royal Mail",
      trackingNumber: "AB123456789GB",
    });
    expect(f.json.ok).toBe(true);
    expect(f.json.result.fulfillmentStatus).toBe("fulfilled");
    // Merchant-entered, never confirmed by a carrier — and never claimed to be.
    expect(f.json.result.customerNotified).toBe(false);

    const after = await merchant.get(`/api/orders/${orderId}`);
    expect(after.json.fulfillmentStatus).toBe("fulfilled");
    expect(after.json.fulfillments[0].trackingVerified).toBe(false);
    expect(after.json.fulfillments[0].trackingNumber).toBe("AB123456789GB");
    expect(after.json.timeline.some((e: any) => e.type === "fulfilled")).toBe(true);
  });

  it("treats refunded units as no longer needing shipping", async () => {
    const v = await makeVariant("partialfulfil", 5, 2000, true);
    const orderId = await buy(v.id, 3);
    const detail = await merchant.get(`/api/orders/${orderId}`);
    const lineId = detail.json.lines[0].id;

    await merchant.invoke("orders.refund", { orderId, lines: [{ orderLineId: lineId, quantity: 1 }] });
    const f = await merchant.invoke("orders.fulfill", {
      orderId,
      lines: [{ orderLineId: lineId, quantity: 2 }],
    });

    // Two shipped, one refunded, nothing outstanding — leaving this
    // `partially_fulfilled` sends a merchant looking for a parcel to send.
    expect(f.json.result.fulfillmentStatus).toBe("fulfilled");
  });

  it("appends notes to the timeline without overwriting anything", async () => {
    const v = await makeVariant("notes", 5);
    const orderId = await buy(v.id, 1);

    await merchant.invoke("orders.addNote", { orderId, note: "Customer called about delivery" });
    await merchant.invoke("orders.addNote", {
      orderId,
      note: "Shipped early as a courtesy",
      visibility: "customer",
    });

    const after = await merchant.get(`/api/orders/${orderId}`);
    const notes = after.json.timeline.filter((e: any) => e.type === "note");
    expect(notes).toHaveLength(2);
    expect(notes.map((n: any) => n.visibility).sort()).toEqual(["customer", "internal"]);
    // Every entry is attributable — a timeline whose author is unknown is not a record.
    expect(notes.every((n: any) => n.actorLabel)).toBe(true);
  });

  it("reports an unsendable confirmation rather than claiming it was sent", async () => {
    const v = await makeVariant("resend", 5);
    const orderId = await buy(v.id, 1);

    const r = await merchant.invoke("orders.resendConfirmation", {
      orderId,
      to: "someone@markii.shop",
    });
    expect(r.json.ok).toBe(true);
    expect(r.json.result.queued).toBe(true);

    // SES is not wired, so the honest outcome is a failure on the timeline —
    // never a success the merchant would act on.
    const events = await sql`select type from order_events
      where order_id = ${orderId} and type in ('email_sent', 'email_failed')`;
    expect(events.length).toBeGreaterThan(0);
  });

  it("keeps another org out of an order it does not own", async () => {
    const outsider = new Client();
    const { email } = await signUpMerchant(outsider, "orders-outsider");
    cleanup.merchantEmails.push(email);

    const v = await makeVariant("tenancy", 5);
    const orderId = await buy(v.id, 1);

    expect((await outsider.get(`/api/orders/${orderId}`)).status).toBe(404);
    expect(refused(await outsider.invoke("orders.addNote", { orderId, note: "hi" }))).toBe(true);
    expect(
      refused(await outsider.invoke("orders.refund", { orderId, amountMinor: 100 })),
    ).toBe(true);

    // …and sees an empty list, not somebody else's. A list route that leaks is
    // worse than a detail route that does: one id versus every order.
    const list = await outsider.get("/api/orders");
    expect(list.status).toBe(200);
    expect(list.json.items).toEqual([]);
    expect(list.json.total).toBe(0);
    expect(list.json.totals.byCurrency).toEqual([]);
  });

  it("lists orders with their itemisation and per-currency totals", async () => {
    const v = await makeVariant("list", 5);
    const orderId = await buy(v.id, 2);
    // These tests buy by x402, which is test money and in no total (D83).
    await sql`update orders set provider = 'stripe' where id = ${orderId}`;

    const list = await merchant.get(`/api/orders?siteId=${site.id}&limit=100`);
    expect(list.status).toBe(200);
    expect(list.json.total).toBeGreaterThan(0);
    expect(list.json.total).toBe(list.json.items.length);

    const row = list.json.items.find((o: any) => o.id === orderId);
    expect(row).toBeDefined();
    expect(row.itemised).toBe(true);
    expect(row.lineCount).toBe(1);
    expect(row.unitCount).toBe(2);
    expect(row.refundableMinor).toBe(row.amountCents - row.refundedMinor);
    // Newest first by default.
    expect(list.json.items[0].id).toBe(orderId);

    // Totals are per currency and never summed across it, and every row's net
    // is its own gross less its own refunds.
    expect(list.json.totals.byCurrency.length).toBeGreaterThan(0);
    for (const c of list.json.totals.byCurrency) {
      expect(c.netMinor).toBe(c.grossMinor - c.refundedMinor);
      expect(c.paidOrderCount).toBeLessThanOrEqual(c.orderCount);
    }
    const counted = list.json.totals.byCurrency.reduce((n: number, c: any) => n + c.orderCount, 0);
    expect(counted + list.json.totals.testOrderCount).toBe(list.json.total);

    // Findable by the order number a merchant would paste from a support email.
    const { number } = list.json.items.find((o: any) => o.id === orderId);
    const byNumber = await merchant.get(`/api/orders?q=${encodeURIComponent(`#${number}`)}`);
    expect(byNumber.json.items.map((o: any) => o.id)).toContain(orderId);
  });

  it("keeps unpaid orders out of the revenue total while still listing them", async () => {
    const before = await merchant.get(`/api/orders?siteId=${site.id}&limit=100`);
    const grossBefore = before.json.totals.byCurrency.reduce(
      (n: number, c: any) => n + c.grossMinor,
      0,
    );

    const [pending] = await sql`insert into orders
      (site_id, product_id, quantity, status, amount_cents, currency, provider)
      values (${site.id}, ${p1.id}, 1, 'pending', 999900, 'USD', 'stripe') returning *`;
    cleanup.orderIds.push(pending.id);

    const after = await merchant.get(`/api/orders?siteId=${site.id}&limit=100`);
    // The order is listed — it exists and the merchant should see it…
    expect(after.json.total).toBe(before.json.total + 1);
    expect(after.json.items.map((o: any) => o.id)).toContain(pending.id);
    // …but a payment that never arrived is not revenue.
    const grossAfter = after.json.totals.byCurrency.reduce(
      (n: number, c: any) => n + c.grossMinor,
      0,
    );
    expect(grossAfter).toBe(grossBefore);

    const onlyPending = await merchant.get(`/api/orders?siteId=${site.id}&status=pending`);
    expect(onlyPending.json.items.every((o: any) => o.status === "pending")).toBe(true);
    expect(onlyPending.json.total).toBeGreaterThan(0);
    expect(onlyPending.json.totals.byCurrency.every((c: any) => c.grossMinor === 0)).toBe(true);
  });

  it("refuses a filter value it cannot honour instead of ignoring it", async () => {
    // `refunded` is a *financial* status. Silently dropping it would answer with
    // every order, which reads as "all of these were refunded".
    const bad = await merchant.get("/api/orders?status=refunded");
    expect(bad.status).toBe(400);

    const ok = await merchant.get("/api/orders?financialStatus=refunded");
    expect(ok.status).toBe(200);
    expect(ok.json.items.every((o: any) => o.financialStatus === "refunded")).toBe(true);

    // A rail with no column value, and a §13 filter with no column at all —
    // both refused by name rather than quietly returning the whole list.
    expect((await merchant.get("/api/orders?provider=paypal")).status).toBe(400);
    expect((await merchant.get("/api/orders?exception=true")).status).toBe(400);
    expect((await merchant.get("/api/orders?paymentStatus=paid")).status).toBe(400);

    // The export shares the filter builder, so it refuses identically. An export
    // that applied a wider filter than the screen is the copy that reaches an
    // accountant.
    expect((await merchant.get("/api/orders/export?exception=true")).status).toBe(400);
    expect((await merchant.get("/api/orders/export?status=refunded")).status).toBe(400);
  });

  it("exports every transaction the store's settlement screen counts", async () => {
    const path = `/api/finances/sites/${site.id}`;
    const { json } = await merchant.get(path);
    const csv = await merchant.getRaw(`${path}/export`);
    expect(csv.status).toBe(200);
    const rows = csv.text.trim().split("\r\n");
    expect(rows[0]).toBe("id,order_number,date,product,quantity,amount,currency,provider,status,tx_hash,agent,refunded");
    expect(json.transactions.total).toBeGreaterThan(0);
    expect(rows.length - 1).toBe(json.transactions.total);
  });

  it("exports the same orders the list shows, as a csv", async () => {
    const list = await merchant.get(`/api/orders?siteId=${site.id}&limit=100`);
    const csv = await merchant.getRaw(`/api/orders/export?siteId=${site.id}`);

    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("attachment");
    // One org's ledger — never a shared cache.
    expect(csv.headers.get("cache-control")).toContain("private");

    const rows = csv.text.trim().split("\r\n");
    expect(rows[0]).toBe(
      "id,order_number,created_at,site,status,financial_status,fulfillment_status,payment_rail,currency," +
        "subtotal,discount,tax,shipping,total,refunded,email,shipping_method,ship_to_name,ship_to_line1,ship_to_line2," +
        "ship_to_city,ship_to_region,ship_to_postal_code,ship_to_country,ship_to_phone,product,quantity,tx_hash,agent",
    );

    // Header plus exactly the rows the list reported — no truncation, no extras.
    expect(rows.length - 1).toBe(list.json.total);
    const csvIds = rows
      .slice(1)
      .map((r: string) => Number(r.split(",")[0]))
      .sort((a: number, b: number) => a - b);
    const listIds = list.json.items
      .map((o: any) => o.id)
      .sort((a: number, b: number) => a - b);
    expect(csvIds).toEqual(listIds);

    const cells = rows[1].split(",");
    // The rail is named as such, not flattened into "payment method".
    // The newest order is the one the list test above moved to card.
    expect(cells[7]).toBe("stripe");
    // Money is a plain decimal in the row's own currency: no symbol (not a
    // digit) and no grouping separator (a column break in a CSV).
    for (const i of [9, 10, 11, 12, 13, 14]) {
      expect(cells[i]).toMatch(/^-?\d+(\.\d+)?$/);
    }

    // The decimal point is placed, not the value changed — removing it recovers
    // the exact minor-unit integer, whatever the currency's exponent.
    const top = list.json.items.find((o: any) => o.id === Number(cells[0]));
    expect(top).toBeDefined();
    expect(Number(cells[13].replace(".", ""))).toBe(top.amountCents);
    expect(Number(cells[9].replace(".", ""))).toBe(top.subtotalMinor);
  });
});
