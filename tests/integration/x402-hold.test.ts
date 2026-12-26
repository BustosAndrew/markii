import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invokeAction } from "@/lib/actions";
import { loadStore } from "@/lib/commerce/cart";
import { usableRails } from "@/lib/payments";
import { loadFacts } from "@/lib/readiness/compute";
import { Cleanup, createTestStore, sql } from "./helpers";

/** x402 on hold (D87). Run in this process, because the dev server the tests need has it switched on. */

const cleanup = new Cleanup();
let siteId: number;
let orgId: string;
let slug: string;
const update = (paymentProviders: object) =>
  invokeAction("sites.update", { siteId, paymentProviders }, { actor: { type: "system", id: "test", orgId } });
const stored = async () => (await sql`select payment_providers p from sites where id = ${siteId}`)[0].p;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "x402-hold");
  [siteId, orgId, slug] = [store.site.id, store.orgId, store.slug];
}, 60_000);
beforeEach(async () => {
  vi.stubEnv("DEMO_SKIP_PAYMENT_VERIFICATION", "");
  await sql`update sites set payment_providers = ${sql.json({ x402: true, stripe: true })} where id = ${siteId}`;
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => cleanup.run());

describe("while x402 is on hold", () => {
  it("a store that had it on offers it nowhere, and keeps its choice", async () => {
    const site = await loadStore(slug);
    expect(site.paymentProviders).toEqual({ x402: false, stripe: true });
    // Asked with the stored choice too: the rail itself refuses.
    expect((await usableRails({ ...site, paymentProviders: await stored() })).x402).toBe(false);
    expect((await loadFacts(orgId, {})).stores[0].paymentProviders.x402).toBe(false);
    expect((await stored()).x402).toBe(true);
  });

  it("cannot be switched on, and never blocks another setting", async () => {
    await update({ x402: true, stripe: false });
    expect(await stored()).toMatchObject({ x402: true, stripe: false });
    await update({ x402: false, stripe: true });
    await expect(update({ x402: true, stripe: true })).rejects.toThrow(/not available yet/);
    expect((await stored()).x402).toBe(false);
  });

  it("is offered again where payments are pretend, but not in production", async () => {
    vi.stubEnv("DEMO_SKIP_PAYMENT_VERIFICATION", "1");
    expect((await usableRails(await loadStore(slug))).x402).toBe(true);
    vi.stubEnv("VERCEL_ENV", "production");
    expect((await usableRails(await loadStore(slug))).x402).toBe(false);
  });
});
