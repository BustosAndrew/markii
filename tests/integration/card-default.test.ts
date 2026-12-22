import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackCart } from "./helpers";

/**
 * Card is what a new store offers (D58). It used to be x402, which settles on a
 * test network, so a new store marked orders paid that nobody had paid for and
 * its setup checklist called payments done.
 */
describe("card is the default payment method", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  let orgId: string;

  const paymentsStep = async (siteId: number) => {
    const res = await merchant.get("/api/setup");
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json.stores.find((s: any) => s.siteId === siteId).steps.find((s: any) => s.id === "payments");
  };

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "card-default");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
  }, 120_000);

  afterAll(async () => {
    await cleanup.run();
  }, 120_000);

  it("creates a store with card on and x402 off, and does not call payments done yet", async () => {
    const slug = `test-card-default-${Date.now()}`;
    const res = await merchant.post("/api/sites", { name: "Card Default", slug });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    cleanup.siteIds.push(res.json.id);
    expect(res.json.paymentProviders).toEqual({ x402: false, stripe: true });
    expect(await paymentsStep(res.json.id)).toMatchObject({ status: "todo" });
  });

  it("opens card when checkout names no rail, and x402 only for a store that takes nothing else", async () => {
    const store = await createTestStore(cleanup, "card-default", { orgId });
    expect((await paymentsStep(store.site.id)).status).toBe("todo"); // x402 with a wallet is still a test network

    const cart = await shopper.post(`/_sites/${store.slug}/api/cart`, { productId: store.products[0].id, quantity: 1 });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    const open = () => shopper.post(`/_sites/${store.slug}/api/checkout/session`, { cartToken: cart.json.token });

    // Neither rail on: the refusal names the rail it would have used.
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: false })} where id = ${store.site.id}`;
    const none = await open();
    expect(none.status, JSON.stringify(none.json)).toBe(409);
    expect(none.json.error.message).toMatch(/does not accept stripe/);

    await sql`update sites set payment_providers = ${sql.json({ x402: true, stripe: false })} where id = ${store.site.id}`;
    const x402 = await open();
    expect(JSON.stringify(x402.json)).not.toMatch(/does not accept/);
  });

  it.skipIf(!process.env.STRIPE_SECRET_KEY)("advertises card, and finishes the step, once Stripe can take charges", async () => {
    const store = await createTestStore(cleanup, "card-ready", { orgId });
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: true })} where id = ${store.site.id}`;
    const agentMd = async () => (await shopper.getRaw(`/_sites/${store.slug}/agent.md`)).text;
    expect(await agentMd()).toContain("Agent checkout is not enabled");

    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`${orgId}-stripe`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: "acct_test", chargesEnabled: "true" })})`;
    expect(await agentMd()).toContain("Purchase by card");
    expect((await paymentsStep(store.site.id)).status).toBe("done");
  });
});
