import { createServerClient } from "@supabase/ssr";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A shopper's own account (§18.3, D72): a forgotten password, a changed one, and
 * the orders they can and cannot open.
 *
 * Links are minted through Supabase's admin API, the way the route mints them,
 * because no test can read the inbox they are mailed to.
 */

const AUTH = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const cleanup = new Cleanup();

let slug: string;
let siteId: number;
let orgId: string;

async function admin(path: string, body: unknown): Promise<any> {
  const res = await fetch(`${AUTH}${path}`, {
    method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} failed: ${await res.text()}`);
  return res.json();
}

async function createUser(label: string, kind: "customer" | "staff" = "customer") {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
  const email = `test-account-${label}-${stamp}@markii.shop`;
  const password = `Sh!${stamp}bB9`;
  await admin("/admin/users", { email, password, email_confirm: true, app_metadata: { user_kind: kind } });
  cleanup.shopperEmails.push(email);
  return { email, password };
}

const link = async (email: string, type = "recovery"): Promise<string> => {
  const made = await admin("/admin/generate_link", { type, email });
  return made.hashed_token ?? made.properties.hashed_token;
};

const auth = (path: string) => `/_sites/${slug}/api/auth/${path}`;
const signIn = (client: Client, email: string, password: string, extra = {}) =>
  client.post(auth("sign-in"), { email, password, ...extra });

async function signedIn(user: { email: string; password: string }) {
  const client = new Client();
  expect((await signIn(client, user.email, user.password)).status).toBe(200);
  return client;
}

const account = (client: Client, path = "", headers: Record<string, string> = {}) =>
  client.getRaw(`/_sites/${slug}/account${path}`, headers);

/** A plain form post, as the pages make: the answer is where it sends the browser. */
async function submit(path: string, fields: Record<string, string>) {
  const res = await fetch(`${BASE_URL}${auth(path)}`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": new Client().address },
    body: new URLSearchParams(fields),
  });
  return { status: res.status, to: new URL(res.headers.get("location") ?? "about:blank", BASE_URL) };
}

/** Unlike any id, so a page that took one for the other would be caught (D167). */
const numberOf = (id: number) => id + 500_000;

async function insertOrder(o: { site?: number; customerId?: number | null; email: string; status?: string }) {
  const [row] = await sql`insert into orders
    (site_id, amount_cents, subtotal_minor, currency, provider, status, email, customer_id, financial_status)
    values (${o.site ?? siteId}, 1400, 1400, 'USD', 'stripe', ${o.status ?? "success"}, ${o.email},
            ${o.customerId ?? null}, 'paid')
    returning id`;
  cleanup.orderIds.push(row.id);
  await sql`update orders set number = ${numberOf(row.id)} where id = ${row.id}`;
  await sql`insert into order_lines (order_id, title, quantity, unit_price_minor, subtotal_minor, total_minor)
    values (${row.id}, 'Field Guide', 1, 1400, 1400, 1400)`;
  return row.id as number;
}

beforeAll(async () => {
  const store = await createTestStore(cleanup, "account");
  ({ slug, orgId } = store);
  siteId = store.site.id;
}, 60_000);

afterAll(() => cleanup.run());

describe("a forgotten password", () => {
  it("answers the same for an address with an account and one without", async () => {
    const user = await createUser("known");
    const known = await submit("reset-password", { email: user.email });
    const unknown = await submit("reset-password", { email: `nobody-${Date.now()}@markii.shop` });

    expect(known.status).toBe(303);
    expect(known.to.pathname).toContain("/account/reset");
    expect(known.to.searchParams.get("notice")).toBeTruthy();
    expect(unknown.to.href).toBe(known.to.href);
  });

  it("makes a link for a shopper, and none for a merchant", async () => {
    const shopper = await createUser("mailed");
    const staff = await createUser("staff", "staff");
    const asked = async (email: string) => {
      const [row] = await sql`select recovery_sent_at from auth.users where email = ${email}`;
      return row.recovery_sent_at;
    };

    await submit("reset-password", { email: staff.email });
    await submit("reset-password", { email: shopper.email });
    // The work happens after the answer, so give it a moment.
    await expect.poll(() => asked(shopper.email), { timeout: 15_000 }).toBeTruthy();
    expect(await asked(staff.email)).toBeNull();
  });

  it("sets the new password, ends other sessions, and works once", async () => {
    const user = await createUser("reset");
    const elsewhere = await signedIn(user);
    expect((await account(elsewhere)).text).toContain("api/auth/sign-out");

    const token = await link(user.email);
    // Opening the page, as a mail scanner does, must not use the link up.
    expect((await account(new Client(), `/reset?token=${token}`)).status).toBe(200);

    const browser = new Client();
    const password = `${user.password}-new`;
    expect((await browser.post(auth("update-password"), { token, password })).status).toBe(200);

    expect((await account(browser)).text).toContain("api/auth/sign-out");
    expect((await account(elsewhere)).text).not.toContain("api/auth/sign-out");
    expect((await signIn(new Client(), user.email, user.password)).status).toBe(401);
    expect((await signIn(new Client(), user.email, password)).status).toBe(200);

    const again = await new Client().post(auth("update-password"), { token, password: `${password}2` });
    expect(again.status).toBe(400);
  });

  it("does not use the link up on a password that is too short", async () => {
    const user = await createUser("short");
    const token = await link(user.email);
    const refused = await submit("update-password", { token, password: "short" });
    expect(refused.to.searchParams.get("token")).toBe(token);
    expect(refused.to.searchParams.get("error")).toBeTruthy();

    const taken = await submit("update-password", { token, password: `${user.password}-new` });
    expect(taken.to.pathname.endsWith("/account")).toBe(true);
    expect(taken.to.searchParams.get("notice")).toBeTruthy();
  });

  it("never changes a merchant's password", async () => {
    const staff = await createUser("owner", "staff");
    const token = await link(staff.email);
    const res = await new Client().post(auth("update-password"), { token, password: "Another!pass1" });
    expect(res.status).toBe(400);
    // Theirs still works: Supabase itself is asked, since a storefront refuses them either way.
    const check = await fetch(`${AUTH}/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: KEY, "content-type": "application/json" },
      body: JSON.stringify(staff),
    });
    expect(check.status).toBe(200);
  });
});

describe("changing a password while signed in", () => {
  it("needs the current one, and a session", async () => {
    const user = await createUser("change");
    const client = await signedIn(user);
    const password = `${user.password}-new`;

    expect((await new Client().post(auth("update-password"), { currentPassword: user.password, password })).status).toBe(401);
    expect((await client.post(auth("update-password"), { currentPassword: "not-it-at-all", password })).status).toBe(400);
    expect((await signIn(new Client(), user.email, user.password)).status).toBe(200);

    expect((await client.post(auth("update-password"), { currentPassword: user.password, password })).status).toBe(200);
    expect((await account(client)).text).toContain("api/auth/sign-out");
    expect((await signIn(new Client(), user.email, password)).status).toBe(200);
  });
});

describe("orders", () => {
  it("shows a shopper their own and nobody else's", async () => {
    const user = await createUser("orders");
    const client = await signedIn(user);
    const [customer] = await sql`select id from customers where site_id = ${siteId} and email = ${user.email}`;
    const other = await createTestStore(cleanup, "account-other", { orgId });

    const mine = await insertOrder({ customerId: customer.id, email: "typed-differently@markii.shop" });
    const asGuest = await insertOrder({ email: user.email.toUpperCase() });
    const hidden = [
      await insertOrder({ email: "somebody-else@markii.shop" }),
      await insertOrder({ customerId: customer.id, email: user.email, status: "pending" }),
      await insertOrder({ email: user.email, site: other.site.id }),
    ];

    const list = (await account(client)).text;
    for (const id of [mine, asGuest]) {
      expect(list).toContain(`/account/orders/${numberOf(id)}"`);
      const page = await account(client, `/orders/${numberOf(id)}`);
      expect(page.status).toBe(200);
      expect(page.text).toContain("Field Guide");
      expect(page.text).toContain("$14.00");
    }
    for (const id of hidden) {
      expect(list).not.toContain(`/account/orders/${numberOf(id)}"`);
      expect((await account(client, `/orders/${numberOf(id)}`)).status).toBe(404);
    }
  });

  it("dates an order on the shopper's own day", async () => {
    const user = await createUser("dates");
    const client = await signedIn(user);
    const [customer] = await sql`select id from customers where site_id = ${siteId} and email = ${user.email}`;
    const id = await insertOrder({ customerId: customer.id, email: user.email });
    await sql`update orders set created_at = '2026-10-03T02:30:00Z' where id = ${id}`;
    // Set by Vercel in production: the evening of October 2 in Los Angeles.
    const west = { "x-vercel-ip-timezone": "America/Los_Angeles" };

    for (const path of ["", `/orders/${numberOf(id)}`]) {
      const shown = await account(client, path, west);
      expect(shown.status).toBe(200);
      expect(shown.text).toContain("October 2, 2026");
      expect((await account(client, path)).text).toContain("October 3, 2026");
    }
  });

  it("does not go by an address the merchant put on the customer record", async () => {
    const user = await createUser("edited");
    const client = await signedIn(user);
    const theirs = await insertOrder({ email: `victim-${Date.now()}@markii.shop` });
    await sql`update customers set email = (select email from orders where id = ${theirs})
      where site_id = ${siteId} and email = ${user.email}`;
    expect((await account(client, `/orders/${theirs}`)).status).toBe(404);
  });

  it("sends a signed-out visitor to sign in, and back to the order", async () => {
    const user = await createUser("return");
    const id = await insertOrder({ email: user.email });
    const res = await fetch(`${BASE_URL}/_sites/${slug}/account/orders/${numberOf(id)}`, { redirect: "manual" });
    expect(res.headers.get("location")).toContain(`/account?order=${numberOf(id)}`);

    const back = await submit("sign-in", { ...user, order: String(numberOf(id)) });
    expect(back.to.pathname.endsWith(`/account/orders/${numberOf(id)}`)).toBe(true);
    // Only ever an order's number: anything else is not somewhere to send people.
    const elsewhere = await submit("sign-in", { ...user, order: "//evil.example" });
    expect(elsewhere.to.pathname.endsWith("/account")).toBe(true);
  });

  it("shows downloads only after the password was typed", async () => {
    const user = await createUser("files");
    const id = await insertOrder({ email: user.email });
    const [asset] = await sql`insert into digital_assets (org_id, site_id, storage_path, file_name, content_type, size_bytes)
      values (${orgId}, ${siteId}, ${`test/${id}`}, 'field-guide.pdf', 'application/pdf', 10) returning id`;
    const token = `tok-${id}-${Date.now()}`;
    await sql`insert into download_grants (token, order_id, asset_id, email) values (${token}, ${id}, ${asset.id}, ${user.email})`;

    const typed = await account(await signedIn(user), `/orders/${numberOf(id)}`);
    expect(typed.text).toContain(`/download/${token}`);

    // A session that is real but did not begin with a password.
    const verified = await fetch(`${AUTH}/verify`, {
      method: "POST",
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, "content-type": "application/json" },
      body: JSON.stringify({ type: "magiclink", token_hash: await link(user.email, "magiclink") }),
    });
    const session = await verified.json();
    const jar = new Map<string, string>();
    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookies: { getAll: () => [], setAll: (all) => all.forEach((c) => jar.set(c.name, c.value)) },
    });
    await supabase.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
    const locked = await fetch(`${BASE_URL}/_sites/${slug}/account/orders/${numberOf(id)}`, {
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") },
    });
    const text = await locked.text();
    expect(locked.status).toBe(200);
    expect(text).toContain("Field Guide");
    expect(text).toContain('id="confirm-password"');
    expect(text).not.toContain(token);
    expect(text).not.toContain("field-guide.pdf");
  });
});
