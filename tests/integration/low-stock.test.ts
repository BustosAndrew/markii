import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invokeAction, undoInvocation } from "@/lib/actions";
import { sweepLowStock } from "@/lib/email/low-stock";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/** The merchant hears of each drop once (D81), and never about stock they do not count. */

const cleanup = new Cleanup();
let siteId: number;
let orgId: string;
let plain: number;
let withVariants: number;
let blue: number;
let red: number;

type Mail = { to: string[]; subject: string; text: string };

/** One run, and what it sent this store. Other stores in the database may be told too; they are left out. */
async function run(): Promise<Mail[]> {
  const send = vi.fn<(mail: Mail) => Promise<object>>(async () => ({ sent: true, provider: "resend", id: "test" }));
  const result = await sweepLowStock({ send: send as never });
  expect(result.problems).toEqual([]);
  return send.mock.calls.map(([m]) => m).filter((m) => m.to.includes(`stock-${orgId}@example.com`));
}
const stock = (n: number) => sql`update products set stock = ${n} where id = ${plain}`;
const move = (variantId: number, by: number) => sql`insert into inventory_ledger
  (variant_id, location_id, available_delta, reason, actor_type)
  select ${variantId}, id, ${by}, 'adjustment', 'system' from locations where site_id = ${siteId} limit 1`;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "low-stock");
  siteId = store.site.id;
  orgId = store.site.org_id;
  [plain, withVariants] = store.products.map((p) => p.id as number);
  await sql`update organizations set billing_email = ${`stock-${orgId}@example.com`} where id = ${orgId}`;
  await sql`delete from products where site_id = ${siteId} and id not in (${plain}, ${withVariants})`;
  await sql`update products set name = 'Plain mug' where id = ${plain}`;
  await sql`update products set name = 'Tee' where id = ${withVariants}`;
  await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Main', true)`;
});
beforeEach(async () => {
  await sql`delete from variants where product_id = ${withVariants}`;
  [{ id: blue }, { id: red }] = await sql`insert into variants (product_id, title, option_values, price_minor)
    values (${withVariants}, 'Blue', ${sql.json({ Color: "Blue" })}, 1400), (${withVariants}, 'Red', ${sql.json({ Color: "Red" })}, 1400) returning id`;
  await move(blue, 20);
  await move(red, 20);
  await stock(20);
  await sql`update products set track_stock = true, enabled = true where site_id = ${siteId}`;
  await sql`update sites set status = 'live', low_stock_email_at = 5 where id = ${siteId}`;
  await sql`delete from stock_alerts where product_id in (${plain}, ${withVariants})`;
});
afterAll(() => cleanup.run());

describe("low stock emails", () => {
  it("tells of each drop once, in one email, and again only after restocking", async () => {
    expect(await run()).toHaveLength(0);
    await stock(5);
    await move(blue, -20);
    const [mail, ...rest] = await run();
    expect(rest).toHaveLength(0);
    expect(mail.text).toContain("Plain mug: 5 left");
    expect(mail.text).toContain("- Tee (Blue)");
    expect(mail.text).not.toContain("Red");
    expect(await run()).toHaveLength(0);

    // Lower but still low is not news; gone is.
    await stock(2);
    expect(await run()).toHaveLength(0);
    await stock(0);
    expect((await run())[0].subject).toContain("Out of stock on");
    // Back to a few is not a drop. Back to plenty and down again is.
    await stock(3);
    expect(await run()).toHaveLength(0);
    await stock(50);
    expect(await run()).toHaveLength(0);
    await stock(1);
    expect((await run())[0].text).toContain("Plain mug: 1 left");
  });

  it("does not announce a catalogue that was already low or sold out when it first looked", async () => {
    await stock(1);
    await move(blue, -20);
    expect(await run()).toHaveLength(0);
    await stock(0);
    expect(await run()).toHaveLength(1);
  });

  it("says nothing about products that are switched off or not counted", async () => {
    await run();
    await stock(0);
    await move(red, -20);
    await sql`update products set track_stock = false where id = ${plain}`;
    await sql`update products set enabled = false where id = ${withVariants}`;
    expect(await run()).toHaveLength(0);
  });

  it("sends nothing while switched off or paused, and tells what happened once the store is back", async () => {
    await run();
    await stock(0);
    await sql`update sites set low_stock_email_at = null where id = ${siteId}`;
    expect(await run()).toHaveLength(0);
    await sql`update sites set low_stock_email_at = 5, status = 'paused' where id = ${siteId}`;
    expect(await run()).toHaveLength(0);
    await sql`update sites set status = 'live' where id = ${siteId}`;
    expect(await run()).toHaveLength(1);
  });

  it("with 0, tells only when something sells out", async () => {
    await sql`update sites set low_stock_email_at = 0 where id = ${siteId}`;
    await run();
    await stock(1);
    expect(await run()).toHaveLength(0);
    await stock(0);
    expect(await run()).toHaveLength(1);
  });

  it("says an item that oversells is still for sale", async () => {
    await run();
    await sql`update variants set inventory_policy = 'continue' where id = ${red}`;
    await move(red, -22);
    expect((await run())[0].text).toContain("Tee (Red): still for sale");
  });

  it("tells once when two runs overlap", async () => {
    await run();
    await stock(0);
    // The other run has recorded the drop and not finished yet, so this one still sees the old level.
    let late: Promise<Mail[]> | undefined;
    await sql.begin(async (tx) => {
      await tx`update stock_alerts set level = 'out' where product_id = ${plain}`;
      late = run();
      await new Promise((r) => setTimeout(r, 1500));
    });
    expect(await late).toHaveLength(0);
  });

  it("is set per store, where 0 and off are different, and turning it off can be undone", async () => {
    const actor = { type: "system" as const, id: "test", orgId };
    const at = async () => (await sql`select low_stock_email_at as n from sites where id = ${siteId}`)[0].n;
    await invokeAction("sites.update", { siteId, lowStockEmailAt: 0 }, { actor });
    expect(await at()).toBe(0);
    const off = await invokeAction("sites.update", { siteId, lowStockEmailAt: null }, { actor });
    expect(await at()).toBeNull();
    await undoInvocation(off.invocationId, { actor });
    expect(await at()).toBe(0);
    await expect(invokeAction("sites.update", { siteId, lowStockEmailAt: -1 }, { actor })).rejects.toThrow();
  });

  it("runs only for the scheduler", async () => {
    expect((await fetch(`${BASE_URL}/api/cron/low-stock`)).status).toBe(401);
  });
});
