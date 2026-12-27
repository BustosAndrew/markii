import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * Things a merchant could create from the dashboard and never correct until
 * 2026-12-19: shipping zones and rates, a tier's wording, a customer's details.
 * These are the exact calls those forms make.
 */

const merchant = new Client();
const cleanup = new Cleanup();
let siteId: number;

const act = async (id: string, body: unknown) => {
  const res = await merchant.post(`/api/actions/${id}`, body);
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  return res.json.result;
};

beforeAll(async () => {
  const { email } = await signUpMerchant(merchant, "corrections");
  cleanup.merchantEmails.push(email);
  const orgId = (await merchant.get("/api/me")).json.org.id;
  siteId = (await createTestStore(cleanup, "corrections", { orgId })).site.id;
}, 120_000);

afterAll(async () => {
  await cleanup.run();
}, 60_000);

describe("correcting what was already created", () => {
  it("edits a zone, then changes a rate's type and clears the old limits", async () => {
    const zone = await act("shipping.createZone", { siteId, name: "Home", countries: ["US"] });
    await act("shipping.updateZone", { zoneId: zone.id, name: "North America", countries: ["US", "CA"], provinces: ["QC"] });
    const [savedZone] = await sql`select * from shipping_zones where id = ${zone.id}`;
    expect(savedZone).toMatchObject({ name: "North America", countries: ["US", "CA"], provinces: ["QC"] });

    const rate = await act("shipping.createRate", {
      zoneId: zone.id, name: "Parcel", type: "weight_based", priceMinor: 900, minWeightGrams: 0, maxWeightGrams: 2000,
    });
    await act("shipping.updateRate", {
      rateId: rate.id, type: "flat", priceMinor: 750, minWeightGrams: null, maxWeightGrams: null,
    });
    const [savedRate] = await sql`select * from shipping_rates where id = ${rate.id}`;
    expect(savedRate).toMatchObject({ type: "flat", price_minor: 750, min_weight_grams: null, max_weight_grams: null });

    await act("shipping.deleteRate", { rateId: rate.id });
    expect(await sql`select 1 from shipping_rates where id = ${rate.id}`).toHaveLength(0);
  });

  /** Amounts used to be bare numbers, read in whatever currency the cart was in (D122). */
  it("prices a rate and a discount in the store's own currency unless told another", async () => {
    const zone = await act("shipping.createZone", { siteId, name: "Asia", countries: ["JP"] });
    const rate = await act("shipping.createRate", { zoneId: zone.id, name: "Post", type: "flat", priceMinor: 500 });
    const yen = await act("shipping.createRate", { zoneId: zone.id, name: "Yamato", type: "flat", priceMinor: 900, currency: "jpy" });
    const off = await act("discounts.create", { siteId, title: "Off", type: "fixed", valueMinor: 500 });
    const saved = async () => [
      ...(await sql`select currency from shipping_rates where zone_id = ${zone.id} order by id`),
      ...(await sql`select currency from discounts where id = ${off.id}`),
    ].map((r) => r.currency);
    expect(await saved()).toEqual(["USD", "JPY", "USD"]);

    await act("shipping.updateRate", { rateId: yen.id, currency: "EUR" });
    await act("discounts.update", { discountId: off.id, currency: "EUR" });
    expect(await saved()).toEqual(["USD", "EUR", "EUR"]);
    const listed = await merchant.get(`/api/shipping/zones?siteId=${siteId}`);
    expect(JSON.stringify(listed.json)).toContain('"currency":"EUR"');
    expect((await merchant.post("/api/actions/shipping.createRate", { zoneId: zone.id, name: "x", type: "flat", priceMinor: 1, currency: "euros" })).status).toBe(400);
    await sql`delete from discounts where id = ${off.id}`;
    await act("shipping.deleteRate", { rateId: rate.id });
    await act("shipping.deleteZone", { zoneId: zone.id });
  });

  it("edits a tier's name and description, keeping its handle", async () => {
    const tier = await act("memberships.createTier", { siteId, name: "Gold" });
    await act("memberships.updateTier", { tierId: tier.id, name: "Patron", description: "Early access" });
    const [saved] = await sql`select * from membership_tiers where id = ${tier.id}`;
    expect(saved).toMatchObject({ name: "Patron", description: "Early access", handle: tier.handle });
  });

  it("edits a customer, and refuses an email another customer already has", async () => {
    const stamp = Date.now();
    const a = await act("customers.create", { siteId, email: `corr-a-${stamp}@markii.shop` });
    const b = await act("customers.create", { siteId, email: `corr-b-${stamp}@markii.shop` });
    await act("customers.update", { customerId: a.id, firstName: "Ada", note: "Leave at the door" });

    const clash = await merchant.post("/api/actions/customers.update", {
      customerId: b.id, email: `CORR-A-${stamp}@markii.shop`,
    });
    expect(clash.status).toBe(409);
    const rows = await sql`select email, first_name, note from customers where id in (${a.id}, ${b.id}) order by id`;
    expect(rows[0]).toMatchObject({ first_name: "Ada", note: "Leave at the door" });
    expect(rows[1].email).toBe(`corr-b-${stamp}@markii.shop`);
  });
});
