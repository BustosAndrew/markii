import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * The theme marketplace (D54, migration 0055) against a real database, real
 * storage and a dev server: a designer lists a store's published design, a
 * platform operator reviews it, another org installs it into a draft — and the
 * refusals that keep money and rights straight: no price without the
 * designer's own Stripe, nothing visible before approval, a paid theme only
 * for an org that bought it, and nothing installable once taken down.
 *
 * Paid checkout itself cannot complete here — that needs a real connected
 * account and a card — so the suite proves the call goes to the designer's
 * account (Stripe refuses the fake one) and writes the paid licence directly
 * to test what a licence allows. `stripe-checkout` on the designer's account
 * is pinned in `lib/marketplace/marketplace.test.ts`.
 *
 * Needs `PLATFORM_OPERATOR_EMAILS=@…` like the suspension suite; skips without.
 */
const OPERATOR_DOMAIN = (process.env.PLATFORM_OPERATOR_EMAILS ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .find((s) => s.startsWith("@"))
  ?.slice(1);

describe.skipIf(!OPERATOR_DOMAIN)("theme marketplace", () => {
  const designer = new Client();
  const buyer = new Client();
  const operator = new Client();
  const cleanup = new Cleanup();
  let designerOrg: string;
  let buyerOrg: string;
  let designerSite: number;
  let buyerSite: number;
  let listingId: number;
  let slug: string;

  const act = (c: Client, id: string, input: unknown) => c.post(`/api/actions/${id}`, input);
  const ok = async (c: Client, id: string, input: unknown) => {
    const res = await act(c, id, input);
    expect(res.status, `${id}: ${JSON.stringify(res.json)}`).toBe(200);
    return res.json;
  };

  beforeAll(async () => {
    const op = await signUpMerchant(operator, "mkt-operator", { domain: OPERATOR_DOMAIN });
    cleanup.merchantEmails.push(op.email);
    const d = await signUpMerchant(designer, "mkt-designer");
    cleanup.merchantEmails.push(d.email);
    designerOrg = (await designer.get("/api/me")).json.org.id;
    designerSite = (await createTestStore(cleanup, "mktdesign", { orgId: designerOrg })).site.id;
    const b = await signUpMerchant(buyer, "mkt-buyer");
    cleanup.merchantEmails.push(b.email);
    buyerOrg = (await buyer.get("/api/me")).json.org.id;
    buyerSite = (await createTestStore(cleanup, "mktbuy", { orgId: buyerOrg })).site.id;

    await ok(designer, "builder.startDesign", { siteId: designerSite });
    await ok(designer, "builder.setTheme", { siteId: designerSite, themeId: "noir" });
    await ok(designer, "builder.publish", { siteId: designerSite });
  }, 300_000);

  afterAll(async () => cleanup.run(), 120_000);

  it("will not price a theme for a designer with no Stripe account to be paid into", async () => {
    const res = await act(designer, "marketplace.createListing", { siteId: designerSite, name: "Night Shop", priceMinor: 4900 });
    expect(res.status).toBe(409);
    expect(res.json.error.details.reason).toBe("seller_not_connected");
  });

  it("refuses preview images hosted elsewhere, then starts a free listing", async () => {
    const foreign = await act(designer, "marketplace.createListing", { siteId: designerSite, name: "Night Shop", previewImages: ["https://example.com/shot.png"] });
    expect(foreign.status).toBe(400);
    expect(foreign.json.error.details.reason).toBe("external_images");

    const created = await ok(designer, "marketplace.createListing", { siteId: designerSite, name: `Night Shop ${Date.now()}`, summary: "Dark and quiet" });
    listingId = created.result.listingId;
    slug = created.result.slug;
    expect(created.result).toMatchObject({ status: "draft", priceMinor: 0, latestVersion: 0, listedVersion: null });
  });

  it("shows buyers nothing before an operator approves it", async () => {
    await ok(designer, "marketplace.submitListing", { listingId });
    expect((await act(designer, "marketplace.submitListing", { listingId })).status).toBe(409);
    const mine = (await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId);
    expect(mine).toMatchObject({ status: "pending", latestVersion: 1, listedVersion: null });
    expect(mine.versions[0]).toMatchObject({ version: 1, themeId: "noir" });

    const list = (await buyer.get("/api/marketplace/themes")).json.items.map((t: { slug: string }) => t.slug);
    expect(list).not.toContain(slug);
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).status).toBe(404);
    expect((await buyer.post(`/api/marketplace/themes/${slug}/install`, { siteId: buyerSite })).status).toBe(404);
  });

  it("keeps review an operator's: a merchant is refused, a rejection needs a reason the designer sees", async () => {
    expect((await buyer.get("/api/me")).status).toBe(200);
    expect((await buyer.get("/api/admin/marketplace")).status).toBe(403);
    expect((await buyer.post(`/api/admin/marketplace/${listingId}/review`, { decision: "approve" })).status).toBe(403);

    const queue = (await operator.get("/api/admin/marketplace?status=pending")).json.items.map((l: { id: number }) => l.id);
    expect(queue).toContain(listingId);
    const detail = (await operator.get(`/api/admin/marketplace/${listingId}`)).json;
    expect(detail.latest).toMatchObject({ version: 1, themeId: "noir" });
    expect(detail.latest.packageUrl).toMatch(/^https:\/\//);

    expect((await operator.post(`/api/admin/marketplace/${listingId}/review`, { decision: "reject" })).status).toBe(400);
    const rejected = await operator.post(`/api/admin/marketplace/${listingId}/review`, { decision: "reject", note: "Add a footer before listing." });
    expect(rejected.status, JSON.stringify(rejected.json)).toBe(200);
    const mine = (await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId);
    expect(mine).toMatchObject({ status: "rejected", reviewNote: "Add a footer before listing." });
    // The decision lands in the designer's own audit log, as Markii's.
    const [row] = await sql`select actor_type from action_invocations where action_id = 'platform.reviewListing' and org_id = ${designerOrg} order by id desc limit 1`;
    expect(row?.actor_type).toBe("operator");
  });

  it("lists an approved version, and another org installs it into a draft", async () => {
    await ok(designer, "marketplace.submitListing", { listingId });
    const approved = await operator.post(`/api/admin/marketplace/${listingId}/review`, { decision: "approve" });
    expect(approved.status, JSON.stringify(approved.json)).toBe(200);
    expect(approved.json.result).toMatchObject({ status: "listed", listedVersion: 2 });

    const theme = (await buyer.get(`/api/marketplace/themes/${slug}`)).json;
    expect(theme).toMatchObject({ slug, free: true, owned: true, yours: false, version: 2, themeId: "noir" });

    const dry = await buyer.post(`/api/marketplace/themes/${slug}/install?dryRun=1`, { siteId: buyerSite, discardUnpublished: true });
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    const installed = await buyer.post(`/api/marketplace/themes/${slug}/install`, { siteId: buyerSite, discardUnpublished: true });
    expect(installed.status, JSON.stringify(installed.json)).toBe(200);
    expect(installed.json.theme).toMatchObject({ slug, version: 2 });
    const design = (await buyer.get(`/api/builder/sites/${buyerSite}`)).json;
    expect(design.themeId).toBe("noir");
    // A draft edit only — the buyer's storefront is unchanged until they publish.
    const [site] = await sql`select theme_id from sites where id = ${buyerSite}`;
    expect(site.theme_id).not.toBe("noir");
  });

  it("charges a paid theme on the designer's own account, and only a buyer installs it", async () => {
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_mkt_${Date.now()}`}, ${designerOrg}, 'stripe', 'connected', ${sql.json({ accountId: "acct_markii_test_none" })})`;
    await ok(designer, "marketplace.updateListing", { listingId, priceMinor: 4900 });

    expect((await buyer.post(`/api/marketplace/themes/${slug}/install`, { siteId: buyerSite })).json.error.details.reason).toBe("not_owned");
    // Stripe is asked on the designer's (fake) account and refuses it: the request never went to Markii's own.
    const buy = await act(buyer, "marketplace.buyTheme", { listingId });
    expect(buy.status).toBe(502);
    const [pending] = await sql`select count(*)::int as n from theme_purchases where listing_id = ${listingId}`;
    expect(pending.n).toBe(0);

    await sql`insert into theme_purchases (listing_id, buyer_org_id, version, price_minor, currency, seller_account_id, status, created_by, paid_at)
      values (${listingId}, ${buyerOrg}, 2, 4900, 'USD', 'acct_markii_test_none', 'paid', 'test', now())`;
    expect((await act(buyer, "marketplace.buyTheme", { listingId })).json.error.details.reason).toBe("already_owned");
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).json).toMatchObject({ owned: true, free: false });
    expect((await buyer.post(`/api/marketplace/themes/${slug}/install?dryRun=1`, { siteId: buyerSite, discardUnpublished: true })).status).toBe(200);
    expect((await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId).sales).toBe(1);
  });

  it("lets a buyer keep what they paid for after a withdrawal — and nobody install after a takedown", async () => {
    await ok(designer, "marketplace.withdrawListing", { listingId });
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).status).toBe(200);
    expect((await buyer.post(`/api/marketplace/themes/${slug}/install?dryRun=1`, { siteId: buyerSite, discardUnpublished: true })).status).toBe(200);

    const down = await operator.post(`/api/admin/marketplace/${listingId}/delist`, { reason: "Image rights complaint." });
    expect(down.status, JSON.stringify(down.json)).toBe(200);
    const refused = await buyer.post(`/api/marketplace/themes/${slug}/install?dryRun=1`, { siteId: buyerSite, discardUnpublished: true });
    expect(refused.status).toBe(409);
    expect(refused.json.error.details.reason).toBe("delisted");
    expect((await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId)).toMatchObject({
      status: "delisted",
      reviewNote: "Image rights complaint.",
    });
  });
});
