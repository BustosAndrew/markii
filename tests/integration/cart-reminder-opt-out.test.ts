import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepAbandonedCarts } from "@/lib/email/abandoned-carts";
import { sealOptOut } from "@/lib/email/cart-reminders";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A shopper stopping one store's cart reminders (D150), from the link in the email
 * to the next reminder not being sent. The sweep has a fake sender; the page and the
 * button are the real ones.
 */

const cleanup = new Cleanup();
let store: Awaited<ReturnType<typeof createTestStore>>;
let other: typeof store;
let n = 0;

type Mail = { to: string; text: string; html: string; unsubscribeUrl: string };

async function run(): Promise<Mail[]> {
  const send = vi.fn<(orgId: string, mail: Mail) => Promise<object>>(async () => ({ sent: true, provider: "ses", id: "test" }));
  await sweepAbandonedCarts(new Date(), { send: send as never });
  return send.mock.calls.map(([, m]) => m).filter((m) => m.to.toLowerCase().endsWith("@stop.example"));
}

async function cart(to: string, site = store) {
  const [c] = await sql`insert into carts (token, site_id, email, expires_at, updated_at)
    values (${`stop_${Date.now()}_${n++}`}, ${site.site.id}, ${to}, now() + interval '10 days', now() - interval '3 hours') returning id`;
  await sql`insert into cart_lines (cart_id, product_id, quantity, unit_price_minor_at_add) values (${c.id}, ${site.products[0].id}, 1, 1400)`;
}

const optOuts = async (email: string) => (await sql`select site_id from cart_reminder_opt_outs where email = ${email}`).map((r) => r.site_id);
const url = (path: string, slug = store.site.slug) => `${BASE_URL}/_sites/${slug}${path}`;
const post = (path: string, body = "") =>
  fetch(url(path), { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
const page = async (token: string, lang = "") => (await fetch(url(`${lang}/cart-reminders/${token}`))).text();

beforeAll(async () => {
  store = await createTestStore(cleanup, "stop");
  other = await createTestStore(cleanup, "stop-other");
  await sql`update sites set abandoned_cart_emails = true where id in (${store.site.id}, ${other.site.id})`;
});
beforeEach(async () => {
  await sql`delete from carts where site_id in (${store.site.id}, ${other.site.id})`;
});
afterAll(() => cleanup.run());

describe("stopping cart reminders", () => {
  it("works from the email's link, for that store only, and opening the link changes nothing", async () => {
    await cart("Ada@stop.example");
    const [mail] = await run();
    const token = mail.unsubscribeUrl.split("/").at(-1)!;
    expect(mail.unsubscribeUrl).toContain("/api/cart-reminders/");
    expect(mail.text).toContain(`/cart-reminders/${token}`);

    expect(await page(token)).toContain("Stop cart reminders");
    const opened = await fetch(url(`/api/cart-reminders/${token}`), { redirect: "manual" });
    expect(opened.status).toBe(303);
    expect(await optOuts("ada@stop.example")).toEqual([]);

    const pressed = await post(`/api/cart-reminders/${token}`);
    expect(pressed.status).toBe(303);
    expect(new URL(pressed.headers.get("location")!, url(`/api/cart-reminders/${token}`)).pathname).toMatch(/\/cart-reminders\/[\w-]+$/);
    expect(await optOuts("ada@stop.example")).toEqual([store.site.id]);
    expect(await page(token)).toContain("will not send you any more cart reminders");
    expect((await post(`/api/cart-reminders/${token}`)).status).toBe(303);

    // Another cart, typed another way. The other store was not asked to stop.
    await cart(" ADA@stop.example");
    expect(await run()).toEqual([]);
    await cart("ada@stop.example", other);
    expect(await run()).toHaveLength(1);
    // Receipts are held back by this list, and this did not touch it.
    expect(await sql`select 1 from email_suppressions where email = 'ada@stop.example'`).toHaveLength(0);
  });

  it("works from a mail app's own button, which follows no redirect", async () => {
    const res = await post(`/api/cart-reminders/${sealOptOut(store.site.id, "bo@stop.example")}`, "List-Unsubscribe=One-Click");
    expect(res.status).toBe(200);
    expect(await optOuts("bo@stop.example")).toEqual([store.site.id]);
  });

  it("works while the store is offline", async () => {
    await sql`update sites set status = 'paused' where id = ${store.site.id}`;
    try {
      const token = sealOptOut(store.site.id, "cy@stop.example")!;
      expect(await page(token)).toContain("Stop cart reminders");
      expect((await post(`/api/cart-reminders/${token}`)).status).toBe(303);
      expect(await optOuts("cy@stop.example")).toEqual([store.site.id]);
    } finally {
      await sql`update sites set status = 'live' where id = ${store.site.id}`;
    }
  });

  it("refuses a link made for another store or made up, and says so", async () => {
    for (const token of [sealOptOut(other.site.id, "di@stop.example")!, "made-up"]) {
      expect((await post(`/api/cart-reminders/${token}`, "List-Unsubscribe=One-Click")).status).toBe(404);
      expect((await post(`/api/cart-reminders/${token}`)).status).toBe(303);
      expect(await page(token)).toContain("This link does not work");
    }
    expect(await optOuts("di@stop.example")).toEqual([]);
  });

  it("speaks the shopper's language", async () => {
    await sql`update sites set languages = '["fr"]'::jsonb where id = ${store.site.id}`;
    expect(await page(sealOptOut(store.site.id, "eve@stop.example")!, "/fr")).toContain("Arrêter les rappels");
  });
});
