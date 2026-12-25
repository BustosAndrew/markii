import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, signUpMerchant, sql } from "./helpers";

/**
 * The Google Merchant Center feed (§8) up to Google's door: nothing here calls
 * Google. What is sent there is covered by `lib/google-merchant/*.test.ts`.
 */
describe("the Google product feed", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  const stamp = Date.now();
  let orgId: string;

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "google-feed");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
    const site = await merchant.post("/api/sites", { name: `Feed ${stamp}`, slug: `feed-${stamp}` });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    // Live without the publish button, so no address is asked of a host.
    await sql`update sites set status = 'live' where id = ${site.json.id}`;
    await sql`insert into products (site_id, name, slug, price_cents)
              select ${site.json.id}, 'Tea ' || n, 'tea-' || n, 500 from generate_series(1, 60) n`;
  }, 180_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await cleanup.run();
  });

  /** Google's own library would read the named file and send it to the named address. */
  it("refuses a pasted key that is anything but a service account, before using it", async () => {
    const res = await merchant.put("/api/integrations/google", {
      merchantId: "123",
      serviceAccountJson: JSON.stringify({
        type: "external_account",
        audience: "x",
        subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
        token_url: "http://127.0.0.1:9/",
        credential_source: { file: "package.json" },
      }),
    });
    expect(res.status).toBe(400);
    expect(res.json.error.message).toContain("not a service account key");
    const rows = await sql`select 1 from integrations where org_id = ${orgId} and provider = 'google'`;
    expect(rows.length).toBe(0);
  });

  it("does not sync until it is connected", async () => {
    const res = await merchant.post("/api/integrations/google/sync", {});
    expect(res.status).toBe(400);
    expect(res.json.error.message).toContain("not connected");
  });

  it("counts every product, past the fifty it used to stop at, and reports the country", async () => {
    const private_key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    const config = { merchantId: "123", country: "GB", serviceAccountJson: JSON.stringify({ client_email: "feed@tea.example", private_key }) };
    await sql`insert into integrations (id, org_id, provider, status, config)
              values (${`int_feed_${stamp}`}, ${orgId}, 'google', 'connected', ${sql.json(config)})`;
    const status = await merchant.get("/api/integrations");
    expect(status.json.google).toMatchObject({ status: "connected", merchantId: "123", country: "GB" });
    expect(JSON.stringify(status.json)).not.toContain("PRIVATE KEY");

    const dry = await merchant.post("/api/actions/integrations.syncProducts?dryRun=1", {});
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    expect(dry.json.result).toMatchObject({ total: 60, synced: 0, nextCursor: null });
  });
});
