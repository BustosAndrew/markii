import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * The §4.5 rollup of the year's sales end to end (`docs/PRICING.md`).
 *
 * The arithmetic is the same aggregate the meter already ran, so summing is not
 * what is worth testing. What only a real run can show is the **safety
 * property**: that this is a cache which cannot report a wrong number. Three
 * things carry that, and each is asserted here —
 *
 * 1. a fresh rollup is used, and the meter says so with `yearAsOf`;
 * 2. a **stale** rollup is ignored, and the live sum answers instead — so a cron
 *    that stops running costs a query rather than correctness;
 * 3. a rollup that disagrees with the ledger is **reported** by the drift check
 *    rather than silently trusted or silently repaired.
 */
describe("t12 rollup", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();

  let orgId: string;
  let site: any;

  const secret = process.env.CRON_SECRET;

  const runRollupJob = () =>
    fetch(`${BASE_URL}/api/cron/t12-rollup`, {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => ({})) }));

  const meter = () => merchant.get("/api/billing/usage");
  const rows = () =>
    sql`select * from t12_net_sales where org_id = ${orgId} order by product_class nulls last`;

  /** Inside this calendar year, whatever the date (D120). */
  const inWindow = new Date(Math.max(Date.now() - 30 * 24 * 60 * 60 * 1000, Date.UTC(new Date().getUTCFullYear(), 0, 1)));

  async function seedUsage(amountMinor: number, productClass: "physical" | "digital", occurredAt = inWindow) {
    const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    await sql`insert into usage_records
      (id, org_id, site_id, order_id, type, product_class, amount_minor, currency,
       converted_minor, occurred_at, environment, dedupe_key)
      values (${`ur_t12_${stamp}`}, ${orgId}, ${site.id}, null, 'sale',
       ${productClass}, ${amountMinor}, 'USD', ${amountMinor}, ${occurredAt}, 'production',
       ${`sale:t12:${stamp}`})`;
  }

  beforeAll(async () => {
    if (!secret) {
      throw new Error("CRON_SECRET is not set in this test process; the rollup job is gated on it.");
    }
    const { email } = await signUpMerchant(merchant, "t12");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
    site = (await createTestStore(cleanup, "t12", { orgId })).site;

    await seedUsage(120_00, "physical");
    await seedUsage(80_00, "digital");
  }, 180_000);

  afterAll(async () => {
    await sql`delete from t12_net_sales where org_id = ${orgId}`;
    await sql`delete from usage_records where org_id = ${orgId}`;
    await cleanup.run();
  }, 120_000);

  describe("authentication", () => {
    it("refuses an unauthenticated request", async () => {
      const res = await fetch(`${BASE_URL}/api/cron/t12-rollup`);
      expect(res.status).toBeGreaterThanOrEqual(400);
    });

    it("refuses a wrong secret without naming the variable", async () => {
      const res = await fetch(`${BASE_URL}/api/cron/t12-rollup`, {
        headers: { authorization: "Bearer not-the-secret" },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(await res.json().catch(() => ({})))).not.toMatch(/CRON_SECRET=/);
    });
  });

  it("writes one row per fee class, and never merges them", async () => {
    const res = await runRollupJob();
    expect(res.status).toBe(200);

    const written = await rows();
    const byClass = Object.fromEntries(written.map((r: any) => [r.product_class, r]));
    /**
     * Both count toward one threshold (D120), and each has its own rate above
     * it, so the meter needs to know how much of each there was.
     */
    expect(Number(byClass.physical.net_sales_minor)).toBe(120_00);
    expect(Number(byClass.digital.net_sales_minor)).toBe(80_00);
  });

  it("the meter uses a fresh rollup and says when it was computed", async () => {
    await runRollupJob();

    const res = await meter();
    expect(res.status).toBe(200);
    // Null would mean it summed live — correct, but not what a fresh cache means.
    expect(res.json.yearAsOf, "a fresh rollup should be used").toBeTruthy();
    expect(new Date(res.json.yearAsOf).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  /**
   * **The property that makes the cache safe to ship.** A cron that silently
   * stops must degrade to the exact query the meter used before this existed —
   * not to yesterday's number presented as today's.
   */
  it("ignores a stale rollup and falls back to the live sum", async () => {
    await runRollupJob();

    const fresh = await meter();
    const liveT12 = fresh.json.yearNetSalesMinor;
    expect(fresh.json.yearAsOf).toBeTruthy();

    // Older than MAX_ROLLUP_AGE_MS (26h), and wrong, so trusting it would show.
    await sql`update t12_net_sales
      set computed_at = now() - interval '3 days', net_sales_minor = 999999999
      where org_id = ${orgId}`;

    const stale = await meter();
    expect(stale.json.yearAsOf, "a stale rollup must not be used").toBeNull();
    expect(stale.json.yearNetSalesMinor).toBe(liveT12);
  });

  /** On January 1 the row is hours old and holds a finished year's total. */
  it("ignores a rollup of another year, however recently it was written", async () => {
    await runRollupJob();
    const before = await meter();
    await sql`update t12_net_sales
      set window_start = window_start - interval '1 year', net_sales_minor = 999999999
      where org_id = ${orgId}`;

    const res = await meter();
    expect(res.json.yearAsOf).toBeNull();
    expect(res.json.yearNetSalesMinor).toBe(before.json.yearNetSalesMinor);
    expect(res.json.yearNetSalesMinor).toBe(200_00);
  });

  it("a rollup that disagrees with the ledger is reported, not trusted", async () => {
    // The sweep looks at sellers of the month that ended. `inWindow` is in this one on the 31st and all of January.
    const today = new Date();
    await seedUsage(0, "physical", new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 15)));
    await runRollupJob();
    await sql`update t12_net_sales set net_sales_minor = net_sales_minor + 500
      where org_id = ${orgId} and product_class = 'physical'`;

    const res = await fetch(`${BASE_URL}/api/cron/billing?orgId=${orgId}&dryRun=1`, {
      headers: { authorization: `Bearer ${secret}` },
    }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => ({})) }));
    expect(res.status).toBe(200);

    const mine = (res.json.outcomes ?? []).find((o: any) => o.orgId === orgId);
    expect(mine, "the sweep should have considered this org").toBeTruthy();
    const physical = (mine.drift ?? []).find((d: any) => d.productClass === "physical");
    expect(physical, "the injected disagreement should be reported").toBeTruthy();
    expect(physical.differenceMinor).toBe(-500);

    /**
     * **Reported, never repaired.** Overwriting the row here would destroy the
     * evidence of which side is wrong; the next nightly run rewrites it anyway.
     */
    const after = await rows();
    const stillWrong = after.find((r: any) => r.product_class === "physical");
    expect(stillWrong).toBeTruthy();
    expect(Number(stillWrong!.net_sales_minor)).toBe(120_00 + 500);
  });

  it("drops rows for classes that have aged out of the window", async () => {
    await runRollupJob();
    expect((await rows()).some((r: any) => r.product_class === "digital")).toBe(true);

    // Move the digital sale to an earlier year.
    await sql`update usage_records set occurred_at = now() - interval '400 days'
      where org_id = ${orgId} and product_class = 'digital'`;
    await runRollupJob();

    /**
     * The row must go, not go to zero-by-omission: leaving the old figure would
     * report revenue that has aged out of the window as current.
     */
    expect((await rows()).some((r: any) => r.product_class === "digital")).toBe(false);
    const meterRes = await meter();
    expect(meterRes.json.yearAsOf).toBeTruthy();
  });

  /** Last: it adds sales in other currencies and changes the account's. */
  describe("other currencies (D134)", () => {
    const sell = async (amountMinor: number, currency: string, usdMinor: number | null) => {
      const stamp = `${currency}${Date.now()}`;
      await sql`insert into usage_records
        (id, org_id, site_id, order_id, type, product_class, amount_minor, currency, converted_minor, occurred_at, environment, dedupe_key)
        values (${`ur_${stamp}`}, ${orgId}, ${site.id}, null, 'sale', 'physical', ${amountMinor}, ${currency}, ${usdMinor}, ${inWindow}, 'production', ${`sale:${stamp}`})`;
    };

    it("counts every sale in dollars, and says how many it could not", async () => {
      await sql`delete from t12_net_sales where org_id = ${orgId}`;
      const before = (await meter()).json;
      await sell(500_000, "JPY", 3_087);
      await sell(700_000, "AED", null);

      const live = (await meter()).json;
      expect(live.currency).toBe("USD");
      expect(live.yearNetSalesMinor).toBe(before.yearNetSalesMinor + 3_087);
      expect(live.unconvertedRecordCount).toBe(before.unconvertedRecordCount + 1);
      // The nightly figure is worked out separately, and has to agree.
      expect((await runRollupJob()).status).toBe(200);
      const cached = (await meter()).json;
      expect(cached.yearAsOf).not.toBeNull();
      expect(cached.yearNetSalesMinor).toBe(live.yearNetSalesMinor);
      expect(cached.unconvertedRecordCount).toBe(live.unconvertedRecordCount);
    });

    it("lets the account change currency mid-year, and counts the same sales against the same threshold", async () => {
      const before = (await meter()).json;
      const res = await merchant.patch("/api/org", { currency: "eur" });
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect((await merchant.get("/api/org")).json.currency).toBe("EUR");
      const after = (await meter()).json;
      for (const key of ["currency", "yearNetSalesMinor", "thresholdMinor", "state"]) expect(after[key], key).toBe(before[key]);
    });
  });
});
