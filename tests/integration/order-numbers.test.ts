import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invokeAction, undoInvocation } from "@/lib/actions";
import { storeRecipients } from "@/lib/email/store-recipients";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/** Each store counts its own orders (D167), and chooses which of the team hears of them (D168). */

const cleanup = new Cleanup();
const client = new Client();
const stamp = Date.now();
let orgId: string;
let first: { slug: string; id: number; productId: number };
let second: { slug: string; id: number; productId: number };
let token: string;

const order = async (siteId: number, email = "ada@example.com") =>
  (await sql`insert into orders (site_id, status, amount_cents, currency, provider, financial_status, email)
    values (${siteId}, 'success', 1400, 'USD', 'stripe', 'paid', ${email}) returning id, number`)[0] as unknown as { id: number; number: number };
const get = async (path: string) => {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { authorization: `Bearer ${token}` } });
  return res.headers.get("content-type")?.includes("json") ? res.json() : res.text();
};

beforeAll(async () => {
  const a = await createTestStore(cleanup, "numbers-a");
  orgId = a.orgId;
  const b = await createTestStore(cleanup, "numbers-b", { orgId });
  first = { slug: a.slug, id: a.site.id, productId: a.products[0].id };
  second = { slug: b.slug, id: b.site.id, productId: b.products[0].id };
  await sql`update organizations set billing_email = 'billing@numbers.example' where id = ${orgId}`;
  token = `mk_live_${randomBytes(24).toString("base64url")}`;
  await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix, store_ids)
    values (${`tok_num_${stamp}`}, ${orgId}, 'numbers', 'administrator', ${createHash("sha256").update(token).digest("hex")}, ${token.slice(0, 12)}, '"all"'::jsonb)`;
}, 60_000);
afterAll(async () => {
  await sql`delete from orders where site_id in (${first.id}, ${second.id})`;
  await sql`delete from staff where org_id = ${orgId}`;
  await cleanup.run();
});

describe("order numbers", () => {
  it("start at 1001 in each store and never repeat, however many arrive at once", async () => {
    const made = await Promise.all(Array.from({ length: 12 }, () => order(first.id)));
    expect(made.map((o) => o.number).sort((x, y) => x - y)).toEqual(Array.from({ length: 12 }, (_, i) => 1001 + i));
    expect((await order(second.id)).number).toBe(1001);
  });

  it("are what the shopper is told, and what the merchant finds an order by", async () => {
    const cart = await client.post(`/_sites/${second.slug}/api/cart`, { productId: second.productId, quantity: 1 });
    await trackCart(cleanup, cart.json.token);
    const session = await client.post(`/_sites/${second.slug}/api/checkout/session`, { cartToken: cart.json.token, rail: "x402", email: "eve@example.com" });
    cleanup.checkoutSessionIds.push(session.json.id);
    const paid = await client.post(`/_sites/${second.slug}/api/checkout/session/${session.json.id}/complete`, { paymentReference: `0xnum${stamp}` });
    await trackOrderCascade(cleanup, paid.json.orderId);
    expect(paid.json.orderNumber).toBe(1002);

    for (const query of ["q=%231002", "q=1002", "number=1002"]) {
      const { items } = await get(`/api/orders?siteId=${second.id}&${query}`);
      expect(items, query).toMatchObject([{ id: paid.json.orderId, number: 1002 }]);
    }
    // Both stores have a 1001.
    expect((await get("/api/orders?number=1001")).total).toBe(2);
    const [header, row] = (await get(`/api/orders/export?siteId=${second.id}&number=1002`)).split(/\r?\n/);
    expect(header).toMatch(/^\W?id,order_number,/);
    expect(row).toMatch(new RegExp(`^${paid.json.orderId},1002,`));
  });

  it("do not show the counter behind them", async () => {
    expect(await get(`/api/sites/${first.id}`)).not.toHaveProperty("nextOrderNumber");
  });
});

describe("who gets a store's own emails", () => {
  const actor = () => ({ type: "system" as const, id: "test", orgId });
  const choose = (...ids: string[]) => invokeAction("sites.update", { siteId: first.id, alertStaffIds: ids }, { actor: actor() });
  const member = (name: string, over: { status?: string; stores?: unknown } = {}) =>
    sql`insert into staff (id, org_id, user_id, email, name, role, status, store_ids)
      values (${`st_${name}_${stamp}`}, ${orgId}, ${`user_${name}_${stamp}`}, ${`${name}@numbers.example`}, ${name}, 'viewer', ${over.status ?? "active"}, ${sql.json((over.stores ?? "all") as never)})`;
  const id = (name: string) => `st_${name}_${stamp}`;

  beforeEach(async () => {
    await sql`delete from staff where org_id = ${orgId}`;
    await sql`update sites set alert_staff_ids = default where id = ${first.id}`;
    await member("anna");
    await member("bo", { stores: [first.id] });
    await member("cal", { stores: [second.id] });
    await member("dee", { status: "invited" });
  });

  it("is the billing email until somebody is chosen, and can be undone", async () => {
    expect(await storeRecipients(first.id)).toEqual(["billing@numbers.example"]);
    const chosen = await choose(id("anna"), id("bo"));
    expect((await storeRecipients(first.id)).sort()).toEqual(["anna@numbers.example", "bo@numbers.example"]);
    expect(await storeRecipients(second.id)).toEqual(["billing@numbers.example"]);
    await undoInvocation(chosen.invocationId, { actor: actor() });
    expect(await storeRecipients(first.id)).toEqual(["billing@numbers.example"]);
  });

  it("refuses anyone who could not open the store, and anyone from outside", async () => {
    for (const who of [id("cal"), id("dee"), "someone@else.example"]) {
      await expect(choose(who), who).rejects.toMatchObject({ status: 400, details: { alertStaffIds: [who] } });
    }
    await expect(choose(...Array.from({ length: 6 }, (_, i) => `x${i}`))).rejects.toThrow(/up to 5/);
  });

  it("stops for somebody who leaves, and never stops altogether", async () => {
    await choose(id("anna"), id("bo"));
    await sql`update staff set status = 'disabled' where id = ${id("bo")}`;
    expect(await storeRecipients(first.id)).toEqual(["anna@numbers.example"]);
    // The rest of the settings still save with a name on the list that no longer counts.
    await invokeAction("sites.update", { siteId: first.id, alertStaffIds: [id("anna"), id("bo")], indexed: false }, { actor: actor() });
    await sql`update staff set store_ids = ${sql.json([second.id])} where id = ${id("anna")}`;
    expect(await storeRecipients(first.id)).toEqual(["billing@numbers.example"]);
  });
});
