import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import { hashStorefrontKey } from "@/lib/auth/storefront-key-format";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * What happens to an order nobody signed in for, and to one with nothing to
 * send (D89, D90, D92).
 *
 * Signs nobody up: the merchant is an API token and the member is named by the
 * store's own key, both written straight to the database.
 */
describe("guest memberships, options and fulfilment", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const token = `mk_live_test${randomUUID()}`;
  const storeKey = `mksk_live_test${randomUUID().replaceAll("-", "")}`;
  const auth = { authorization: `Bearer ${token}` };
  let slug: string;
  let siteId: number;
  let tierId: number;

  const shop = (p: string) => `/_sites/${slug}/api${p}`;
  const act = (id: string, input: unknown) => client.call<any>("POST", `/api/actions/${id}`, input, auth);
  const create = async (extra: Record<string, unknown> = {}) => {
    const r = await client.call<any>(
      "POST", "/api/products",
      { siteId, name: `Guest ${randomUUID().slice(0, 8)}`, priceCents: 900, trackStock: false, ...extra }, auth,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json;
  };
  const club = async (days: number | null = 30) => {
    const p = await create();
    await sql`update products set grants_tier_id = ${tierId}, grants_duration_days = ${days} where id = ${p.id}`;
    return p;
  };
  const cartOf = async (items: { productId: number; quantity?: number; variantId?: number }[]) => {
    const c = await client.post(shop("/cart"), { quantity: 1, ...items[0] });
    expect(c.status, JSON.stringify(c.json)).toBeLessThan(300);
    await trackCart(cleanup, c.json.token);
    let cart = c.json;
    for (const item of items.slice(1)) {
      const r = await client.patch(shop(`/cart/${cart.token}`), { add: { quantity: 1, ...item } });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      cart = r.json;
    }
    return cart;
  };
  const session = (cartToken: string, email?: string) =>
    client.post(shop("/checkout/session"), { cartToken, rail: "x402", ...(email ? { email } : {}) });
  const pay = async (cartToken: string, email = "guest@example.com") => {
    const s = await session(cartToken, email);
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    cleanup.checkoutSessionIds.push(s.json.id);
    const done = await client.post(shop(`/checkout/session/${s.json.id}/complete`), {
      paymentReference: `0xtest${randomUUID().replaceAll("-", "")}`,
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    return { orderId: done.json.orderId as number, session: s.json, done: done.json };
  };
  const order = async (id: number) => (await client.call<any>("GET", `/api/orders/${id}`, undefined, auth)).json;
  const membership = async (email: string) =>
    (await sql`select m.*, c.auth_user_id from customer_memberships m join customers c on c.id = m.customer_id
      where c.site_id = ${siteId} and c.email = ${email}`)[0];
  /** Runs as a person would: `orders.refund` is high risk, so a token can only propose it. */
  const refund = async (input: Record<string, unknown>) => {
    const [site] = await sql`select org_id from sites where id = ${siteId}`;
    return invokeAction("orders.refund", input, { actor: { type: "system", id: "test", orgId: site.org_id } });
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "guest-club");
    slug = store.slug;
    siteId = store.site.id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${randomUUID()}`}, ${store.orgId}, 'guest test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
    await sql`insert into storefront_keys (site_id, label, key_hash, prefix)
      values (${siteId}, 'guest test', ${hashStorefrontKey(storeKey)}, 'mksk_live_test')`;
    [{ id: tierId }] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Club', 'club') returning id`;
  });

  afterAll(async () => {
    await cleanup.run();
  });

  it("holds a guest's membership for the address they bought with, and it opens members-only goods", async () => {
    const pass = await club();
    const secret = await create();
    await sql`update products set requires_tier_id = ${tierId} where id = ${secret.id}`;
    const asMember = () =>
      fetch(`${BASE_URL}${shop("/cart")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${storeKey}`, "markii-shopper-email": "ada@example.com" },
        body: JSON.stringify({ productId: secret.id, quantity: 1 }),
      });
    expect((await asMember()).status).toBe(409);

    const cart = await cartOf([{ productId: pass.id }]);
    expect(cart.lines[0].grantsMembership).toBe(true);
    const bought = await pay(cart.token, "Ada@Example.com");
    expect(bought.session.membershipHeldFor).toBe("ada@example.com");
    // Again on the way out, for a shopper who left the page to pay (D101).
    expect(bought.done.membershipHeldFor).toBe("ada@example.com");

    const row = await membership("ada@example.com");
    expect(row).toMatchObject({ tier_id: tierId, order_id: bought.orderId, revoked_at: null, auth_user_id: null });
    const opened = await asMember();
    expect(opened.status, await opened.clone().text()).toBeLessThan(300);
    await trackCart(cleanup, (await opened.json()).token);

    const detail = await order(bought.orderId);
    expect(detail.customerId).toBeNull();
    const said = detail.timeline.map((e: any) => `${e.visibility}: ${e.message}`).join("\n");
    expect(said).toContain("customer: Granted membership: Club.");
    expect(said).toMatch(/internal: Bought without signing in.*ada@example\.com/);
    expect(said).not.toContain("could not be granted");
  });

  it("moves a guest's membership when the order's email is corrected, and a refund still ends it (D103)", async () => {
    const pass = await club();
    const bought = await pay((await cartOf([{ productId: pass.id }])).token, "wrogn@example.com");
    const before = await membership("wrogn@example.com");
    const fixed = await act("orders.updateContact", { orderId: bought.orderId, email: "right@example.com" });
    expect(fixed.status, JSON.stringify(fixed.json)).toBe(200);
    expect(fixed.json.result).toMatchObject({ membershipsMoved: ["Club"], membershipsStayed: [] });
    expect(await membership("wrogn@example.com")).toBeUndefined();
    expect(await membership("right@example.com")).toMatchObject({ id: before.id, ends_at: before.ends_at, order_id: bought.orderId });
    // The page a shopper comes back to says where it is now.
    const again = await client.post(shop(`/checkout/session/${bought.session.id}/complete`), { paymentReference: "0xtestagain" });
    expect(again.json.membershipHeldFor).toBe("right@example.com");

    const line = (await order(bought.orderId)).lines[0];
    await refund({ orderId: bought.orderId, lines: [{ orderLineId: line.id, quantity: 1 }], reason: "other", method: "manual" });
    expect((await membership("right@example.com")).revoked_at).not.toBeNull();
  });

  it("leaves a membership where it is when it is not this order's alone to move (D103)", async () => {
    const pass = await club();
    const buy = async (email: string) => (await pay((await cartOf([{ productId: pass.id }])).token, email)).orderId;
    const stayed = async (orderId: number, email: string) => {
      const r = await act("orders.updateContact", { orderId, email });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.result.membershipsMoved).toEqual([]);
      return r.json.result.membershipsStayed.map((s: any) => s.why);
    };
    const claimed = await buy("claimed@example.com");
    await sql`update customers set auth_user_id = ${`auth_${randomUUID()}`} where site_id = ${siteId} and email = 'claimed@example.com'`;
    expect(await stayed(claimed, "moved1@example.com")).toEqual(["in_use"]);

    const first = await buy("both@example.com");
    const second = await buy("both@example.com");
    expect(await stayed(second, "moved2@example.com")).toEqual(["other_purchase"]);
    expect(await stayed(first, "moved2@example.com")).toEqual(["other_purchase"]);

    await buy("already@example.com");
    const typo = await buy("alraedy@example.com");
    expect(await stayed(typo, "already@example.com")).toEqual(["already_has"]);
    const said = (await order(typo)).timeline.map((e: any) => e.message).join(" ");
    expect(said).toContain("The Club membership did not move: the new address already has one.");
  });

  it("adds a second purchase to the first, and a refund takes back only its own", async () => {
    const pass = await club();
    const first = await pay((await cartOf([{ productId: pass.id }])).token, "twice@example.com");
    const one = (await membership("twice@example.com")).ends_at as Date;
    const second = await pay((await cartOf([{ productId: pass.id }])).token, "twice@example.com");
    const two = (await membership("twice@example.com")).ends_at as Date;
    expect(Math.round((+two - +one) / 86_400_000)).toBe(30);

    const lineId = (await order(second.orderId)).lines[0].id;
    await refund({ orderId: second.orderId, lines: [{ orderLineId: lineId, quantity: 1 }] });
    const after = await membership("twice@example.com");
    expect(after.revoked_at).toBeNull();
    expect(Math.abs(+after.ends_at - +one)).toBeLessThan(60_000);
    expect(after.order_id).toBe(first.orderId);
  });

  it("asks for an address before taking money for one, and only for one", async () => {
    const refused = await session((await cartOf([{ productId: (await club()).id }])).token);
    expect(refused.status).toBe(409);
    expect(refused.json.error.message).toMatch(/membership.*email address/i);
    const plain = await session((await cartOf([{ productId: (await create()).id }])).token);
    expect(plain.status, JSON.stringify(plain.json)).toBe(201);
    expect(plain.json.membershipHeldFor).toBeNull();
    cleanup.checkoutSessionIds.push(plain.json.id);
  });

  it("will not take money for a membership in the one-request agent checkout", async () => {
    const r = await client.post(shop("/checkout"), { productId: (await club()).id, quantity: 1 });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.json)).toMatch(/membership/);
    expect(JSON.stringify(r.json)).not.toContain("accepts");
  });

  const withSizes = async (values: string[]) => {
    const p = await create();
    const made = await act("catalog.setProductOptions", { productId: p.id, options: [{ name: "Size", values }] });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    const rows = await sql`select id, title from variants where product_id = ${p.id} order by position, id`;
    cleanup.variantIds.push(...rows.map((v) => v.id));
    return { id: p.id as number, name: p.name as string, variants: rows as unknown as { id: number; title: string }[] };
  };

  it("refuses to add a product without the size, and picks it when there is only one", async () => {
    const shirt = await withSizes(["S", "M"]);
    const bare = await client.post(shop("/cart"), { productId: shirt.id, quantity: 1 });
    expect(bare.status).toBe(409);
    expect(bare.json.error.message).toContain(shirt.name);
    expect(bare.json.error.details.variants.map((v: any) => v.title)).toEqual(["S", "M"]);
    expect((await cartOf([{ productId: shirt.id, variantId: shirt.variants[1].id }])).lines[0].variantId).toBe(shirt.variants[1].id);

    const single = await withSizes(["One size"]);
    expect((await cartOf([{ productId: single.id }])).lines[0].variantId).toBe(single.variants[0].id);
  });

  it("blocks a cart whose product gained sizes after it was added", async () => {
    const p = await create();
    const cart = await cartOf([{ productId: p.id }]);
    const made = await act("catalog.setProductOptions", { productId: p.id, options: [{ name: "Size", values: ["S", "M"] }] });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    cleanup.variantIds.push(...(await sql`select id from variants where product_id = ${p.id}`).map((v) => v.id));
    const now = await client.get(shop(`/cart/${cart.token}`));
    expect(now.json.issues).toMatchObject([{ code: "unavailable", cause: "option_needed" }]);
    expect((await session(cart.token, "a@example.com")).status).toBe(409);
  });

  it("asks a merchant to ship only what ships", async () => {
    const pass = await club();
    const digital = await pay((await cartOf([{ productId: pass.id }])).token);
    expect(await order(digital.orderId)).toMatchObject({
      fulfillmentStatus: "not_required",
      lines: [{ requiresShipping: false, quantityUnfulfilled: 0 }],
    });
    const nothing = await act("orders.fulfill", { orderId: digital.orderId });
    expect(nothing.status).toBe(409);
    expect(JSON.stringify(nothing.json)).toContain("Nothing on this order needs shipping");

    const mug = await create();
    const mixed = await pay((await cartOf([{ productId: pass.id }, { productId: mug.id, quantity: 2 }])).token);
    const before = await order(mixed.orderId);
    expect(before.fulfillmentStatus).toBe("unfulfilled");
    const passLine = before.lines.find((l: any) => l.productId === pass.id);
    const mugLine = before.lines.find((l: any) => l.productId === mug.id);
    expect([passLine.quantityUnfulfilled, mugLine.quantityUnfulfilled]).toEqual([0, 2]);
    const wrong = await act("orders.fulfill", { orderId: mixed.orderId, lines: [{ orderLineId: passLine.id, quantity: 1 }] });
    expect(wrong.status).toBe(409);

    const sent = await act("orders.fulfill", { orderId: mixed.orderId });
    expect(sent.status, JSON.stringify(sent.json)).toBe(200);
    expect(sent.json.result.lines).toEqual([{ orderLineId: mugLine.id, quantity: 2 }]);
    expect((await order(mixed.orderId)).fulfillmentStatus).toBe("fulfilled");
  });

  it("stops asking for a parcel once it is refunded", async () => {
    const mug = await create();
    const { orderId } = await pay((await cartOf([{ productId: mug.id, quantity: 3 }])).token);
    const line = (await order(orderId)).lines[0].id;
    await act("orders.fulfill", { orderId, lines: [{ orderLineId: line, quantity: 1 }] });
    await refund({ orderId, lines: [{ orderLineId: line, quantity: 1 }] });
    expect((await order(orderId)).fulfillmentStatus).toBe("partially_fulfilled");
    await refund({ orderId, lines: [{ orderLineId: line, quantity: 1 }] });
    expect((await order(orderId)).fulfillmentStatus).toBe("fulfilled");

    const untouched = await pay((await cartOf([{ productId: mug.id }])).token);
    const only = (await order(untouched.orderId)).lines[0].id;
    await refund({ orderId: untouched.orderId, lines: [{ orderLineId: only, quantity: 1 }] });
    expect((await order(untouched.orderId)).fulfillmentStatus).toBe("not_required");
  });
});
