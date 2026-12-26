import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Cleanup,
  Client,
  createTestStore,
  refused,
  signUpMerchant,
  sql,
  trackCart,
  trackOrderCascade,
} from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Digital delivery end to end (§18.8) — the D5 beachhead.
 *
 * The arithmetic and the redemption gate are unit-tested in
 * `lib/commerce/delivery.test.ts`. What only a real request can show is the
 * wiring: that a paid order actually issues a grant, that the download route
 * redirects to storage rather than serving bytes, that the limit holds against
 * a real counter, and that a refund takes the file back.
 */
describe("digital delivery", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();

  let slug: string;
  let site: any;
  let digitalProduct: any;
  let orgId: string;
  let assetId: number;
  /** Rows this file created outside Cleanup's vocabulary. */
  const assetIds: number[] = [];

  const cart = (p = "") => `/_sites/${slug}/api/cart${p}`;
  const checkout = (p = "") => `/_sites/${slug}/api/checkout${p}`;

  /**
   * Points a returned download link at the server under test.
   *
   * The API hands back the storefront's **public** address —
   * `https://{slug}.{ROOT_DOMAIN}/download/{token}` — because that is what a real
   * receipt has to contain, and asserting that is a separate test above. But
   * fetching it here leaves the machine: `createTestStore` inserts the site with
   * raw SQL and never goes through `sites.goLive`, which is what registers the
   * hostname with Vercel and gets it a certificate. So the request died at the
   * TLS handshake with `ECONNRESET`, and five tests failed for a reason that had
   * nothing to do with digital delivery.
   *
   * It only bit where `ROOT_DOMAIN` is a real domain. With `localhost:3000` the
   * same URL resolves locally and everything passed, which is why this sat
   * unnoticed — the suite was environment-dependent without saying so.
   *
   * The path is kept and the origin swapped, plus the `/_sites/{slug}` prefix
   * the proxy adds for a subdomain. What these tests are about is the route:
   * that it 302s to storage rather than proxying (G5), that the limit holds
   * against a real counter, and that a refund revokes.
   */
  const localDownload = (publicUrl: string) => {
    const { pathname, search } = new URL(publicUrl);
    // On `ROOT_DOMAIN=localhost` the link is already `/_sites/{slug}/…`
    // (`tenantBaseUrl`), and prefixing it again 404'd every download test —
    // the same environment dependence as above, in the other direction.
    const path = pathname.startsWith(`/_sites/${slug}/`) ? pathname : `/_sites/${slug}${pathname}`;
    return `${BASE_URL}${path}${search}`;
  };

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "delivery");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;

    const store = await createTestStore(cleanup, "delivery", { orgId });
    slug = store.slug;
    site = store.site;
    [digitalProduct] = store.products;

    // A real file through the real multipart route — the upload path is part of
    // what is under test, not a fixture to fake around.
    const form = new FormData();
    form.set(
      "file",
      new Blob([new Uint8Array(2048).fill(65)], { type: "application/zip" }),
      "test-course.zip",
    );
    form.set("siteId", String(site.id));
    form.set("label", "Test course");

    const res = await merchant.postForm("/api/digital-assets", form);
    if (res.status !== 201) throw new Error(`asset upload failed: ${JSON.stringify(res.json)}`);
    assetId = res.json.id;
    assetIds.push(assetId);

    await merchant.invoke("delivery.attachAsset", {
      productId: digitalProduct.id,
      assetId,
    });
  });

  afterAll(async () => {
    for (const id of assetIds) await sql`delete from digital_assets where id = ${id}`;
    await cleanup.run();
  });

  async function buy(quantity = 1) {
    const c = await shopper.post(cart(), { productId: digitalProduct.id, quantity });
    await trackCart(cleanup, c.json.token);

    const session = await shopper.post(checkout("/session"), {
      cartToken: c.json.token,
      rail: "x402",
    });
    expect(session.status).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);

    const paid = await shopper.post(checkout(`/session/${session.json.id}/complete`), {
      paymentReference: `0xdl${Date.now().toString(16)}${Math.floor(Math.random() * 1e6).toString(16)}`,
    });
    expect(paid.status).toBe(200);
    await trackOrderCascade(cleanup, paid.json.orderId);
    return paid.json;
  }

  it("hands over the download in the same exchange that pays for it", async () => {
    const paid = await buy();

    // The D5 story finishing: bought and *received*, no address, nothing pending.
    expect(paid.delivery.downloads).toHaveLength(1);
    const [dl] = paid.delivery.downloads;
    expect(dl.fileName).toBe("test-course.zip");
    expect(dl.sizeBytes).toBe(2048);
    expect(dl.url).toContain("/download/");
    // The link points at the grant, never at storage — a storage URL would be
    // dead within minutes of the receipt being written.
    expect(dl.url).not.toContain("vercel-blob-signature");
  });

  it("redirects to storage rather than serving the bytes itself", async () => {
    const paid = await buy();
    const url = localDownload(paid.delivery.downloads[0].url);

    const res = await fetch(url, { redirect: "manual" });
    // G5: proxying would pay egress twice and time out on a large file.
    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("vercel-blob-signature=");
    // The shopper gets the file, under the name the merchant uploaded it with.
    const file = await fetch(location);
    expect(file.status).toBe(200);
    expect((await file.arrayBuffer()).byteLength).toBe(2048);
    expect(file.headers.get("content-disposition")).toContain("test-course.zip");
    // And the redirect must not be cacheable — a signed URL outliving its cache
    // entry is a dead link, or worse, a shared one.
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("counts each redemption and meters the bytes for G5", async () => {
    const paid = await buy();
    const url = localDownload(paid.delivery.downloads[0].url);

    await fetch(url, { redirect: "manual" });
    await fetch(url, { redirect: "manual" });

    const [grant] = await sql`select download_count, last_downloaded_at from download_grants
      where order_id = ${paid.orderId}`;
    expect(grant.download_count).toBe(2);
    expect(grant.last_downloaded_at).not.toBeNull();

    const events = await sql`select bytes from download_events e
      join download_grants g on g.id = e.grant_id where g.order_id = ${paid.orderId}`;
    expect(events).toHaveLength(2);
    expect(events.every((e: any) => Number(e.bytes) === 2048)).toBe(true);
  });

  it("enforces a download limit and says which one was hit", async () => {
    await merchant.invoke("delivery.setDownloadPolicy", {
      productId: digitalProduct.id,
      downloadLimit: 2,
      downloadExpiryDays: null,
    });

    const paid = await buy();
    const url = localDownload(paid.delivery.downloads[0].url);
    expect(paid.delivery.downloads[0].downloadLimit).toBe(2);

    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);

    const third = await fetch(url, { redirect: "manual" });
    expect(third.status).toBe(410);
    const body = await third.json();
    expect(body.error.code).toBe("LIMIT_REACHED");
    expect(body.error.details.downloadLimit).toBe(2);

    // Reset for the tests that follow.
    await merchant.invoke("delivery.setDownloadPolicy", {
      productId: digitalProduct.id,
      downloadLimit: null,
      downloadExpiryDays: null,
    });
  });

  /**
   * Download fair use (G12 × G5): a link with no download limit is still
   * throttled per day, so a shared link cannot pull a file without end on
   * Markii's egress. The counter is written directly rather than by ten
   * redemptions — the route reading it is what is under test.
   */
  it("throttles a link used too often in a day without spending a download", async () => {
    const paid = await buy();
    const url = localDownload(paid.delivery.downloads[0].url);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);

    const [g] = await sql`select id from download_grants where order_id = ${paid.orderId}`;
    const key = `dl:${g.id}`;
    // Keyed on the grant id; the token is a credential and must not be a key.
    const [row] = await sql`select count from rate_limit_counters where key = ${key}`;
    expect(row?.count).toBe(1);

    // The window is written with the count: a count on an expired window is
    // reset by the next request (the daily window rolls at UTC midnight).
    const dayStart = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000);
    await sql`update rate_limit_counters set count = 10, window_start = ${dayStart}
              where key = ${key}`;
    const throttled = await fetch(url, { redirect: "manual" });
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = await throttled.json();
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(body.error.details.resolution).toContain("not counted");

    // Throttled, not spent: the merchant's own download count is untouched.
    const [grant] = await sql`select download_count from download_grants where id = ${g.id}`;
    expect(grant.download_count).toBe(1);

    await sql`delete from rate_limit_counters where key = ${key}`;
  });

  it("a merchant can give a legitimate buyer their downloads back", async () => {
    await merchant.invoke("delivery.setDownloadPolicy", {
      productId: digitalProduct.id,
      downloadLimit: 1,
      downloadExpiryDays: null,
    });
    const paid = await buy();
    const url = localDownload(paid.delivery.downloads[0].url);
    await fetch(url, { redirect: "manual" });
    expect((await fetch(url, { redirect: "manual" })).status).toBe(410);

    const [g] = await sql`select id from download_grants where order_id = ${paid.orderId}`;
    const r = await merchant.invoke("delivery.reissueDownload", { grantId: g.id, resetCount: true });
    expect(r.json.ok).toBe(true);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);

    await merchant.invoke("delivery.setDownloadPolicy", {
      productId: digitalProduct.id,
      downloadLimit: null,
      downloadExpiryDays: null,
    });
  });

  it("a refund takes the file back", async () => {
    const paid = await buy();
    const url = localDownload(paid.delivery.downloads[0].url);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);

    const detail = await merchant.get(`/api/orders/${paid.orderId}`);
    const refund = await merchant.invoke("orders.refund", {
      orderId: paid.orderId,
      lines: [{ orderLineId: detail.json.lines[0].id, quantity: 1 }],
    });
    expect(refund.json.ok).toBe(true);
    // Buy, download, refund, keep the file — the whole digital-goods fraud
    // pattern, closed.
    expect(refund.json.result.downloadsRevoked).toBe(1);

    const after = await fetch(url, { redirect: "manual" });
    expect(after.status).toBe(403);
    expect((await after.json()).error.code).toBe("REVOKED");
  });

  it("issues licence keys per unit, and takes them back off sale on refund", async () => {
    const added = await merchant.invoke("delivery.addLicenceKeys", {
      productId: digitalProduct.id,
      keys: ["KEY-AAA-111", "KEY-BBB-222", "KEY-CCC-333"],
    });
    expect(added.json.result.added).toBe(3);

    const paid = await buy(2);
    // Keys are per unit — unlike downloads, the key *is* the thing being sold.
    expect(paid.delivery.licenceKeys).toHaveLength(2);

    const detail = await merchant.get(`/api/orders/${paid.orderId}`);
    const refund = await merchant.invoke("orders.refund", {
      orderId: paid.orderId,
      lines: [{ orderLineId: detail.json.lines[0].id, quantity: 2 }],
    });
    // Off sale, not back in the pool: this customer has seen them (D97).
    expect(refund.json.result.licenceKeyIdsTakenBack).toHaveLength(2);

    const free = await sql`select count(*)::int n from licence_keys
      where product_id = ${digitalProduct.id} and assigned_at is null`;
    expect(free[0].n).toBe(1);
  });

  it("keeps the download while any copy is still paid for (D97)", async () => {
    const paid = await buy(2);
    const url = localDownload(paid.delivery.downloads[0].url);
    const line = (await merchant.get(`/api/orders/${paid.orderId}`)).json.lines[0].id;
    const refundOne = () => merchant.invoke("orders.refund", { orderId: paid.orderId, lines: [{ orderLineId: line, quantity: 1 }] });

    expect((await refundOne()).json.result.downloadsRevoked).toBe(0);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);
    expect((await refundOne()).json.result.downloadsRevoked).toBe(1);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(403);
  });

  it("ignores a re-submitted key list rather than doubling the pool", async () => {
    const again = await merchant.invoke("delivery.addLicenceKeys", {
      productId: digitalProduct.id,
      keys: ["KEY-AAA-111", "KEY-BBB-222", "KEY-DDD-444"],
    });
    expect(again.json.result.added).toBe(1);
    expect(again.json.result.duplicatesIgnored).toBe(2);
  });

  it("reports the pool on the product, so a merchant can see it running out", async () => {
    const detail = await merchant.get(`/api/products/${digitalProduct.id}`);
    // Four loaded across the tests above; the three sold were refunded, and stay off sale.
    expect(detail.json.licenceKeys).toEqual({ available: 1, total: 4, takenBack: 3, owed: 0 });
    expect(JSON.stringify(detail.json)).not.toContain("KEY-AAA-111");
  });

  it("keeps the licence keys out of the audit log", async () => {
    const [row] = await sql`select input from action_invocations
      where action_id = 'delivery.addLicenceKeys' order by occurred_at desc limit 1`;
    // The keys are the product. An audit row holding them is a list of stock to
    // steal, readable by anyone who can read the audit trail.
    expect(JSON.stringify(row.input)).not.toContain("KEY-AAA-111");
    expect(JSON.stringify(row.input)).toContain("redacted");
  });

  it("refuses keys for a variant of some other product", async () => {
    // Such a key could never be claimed by a sale: loaded, counted, and useless.
    const r = await merchant.invoke("delivery.addLicenceKeys", {
      productId: digitalProduct.id,
      variantId: 2_000_000_000,
      keys: ["KEY-EEE-555"],
    });
    expect(r.status).toBe(400);
    const [row] = await sql`select count(*)::int n from licence_keys where key = 'KEY-EEE-555'`;
    expect(row.n).toBe(0);
  });

  it("404s an unknown token without confirming whether it could exist", async () => {
    const res = await fetch(`${BASE_URL}/_sites/${slug}/download/not-a-real-token`, {
      redirect: "manual",
    });
    expect(res.status).toBe(404);
  });

  it("keeps another org out of the assets and grants", async () => {
    const outsider = new Client();
    const { email } = await signUpMerchant(outsider, "delivery-outsider");
    cleanup.merchantEmails.push(email);

    expect(
      refused(await outsider.invoke("delivery.deleteAsset", { assetId })),
    ).toBe(true);
    expect(
      refused(
        await outsider.invoke("delivery.attachAsset", {
          productId: digitalProduct.id,
          assetId,
        }),
      ),
    ).toBe(true);

    const list = await outsider.get("/api/digital-assets");
    expect(list.json.items).toHaveLength(0);
  });
});
