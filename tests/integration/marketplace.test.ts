import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * The theme marketplace (D54, migrations 0055–0056) against a real database,
 * real storage and a dev server: a designer lists a store's published design, a
 * platform operator reviews it, another org installs it into a draft — and the
 * refusals that keep money and rights straight: no price without the
 * designer's own Stripe, nothing visible before approval, the current terms
 * accepted by version, **the designer's licence tiers** filling as stores install, a refund ending one,
 * and nothing installable once taken down.
 *
 * Paid checkout itself cannot complete here — that needs a real connected
 * account and a card — so the suite proves the checkout call goes to the
 * designer's account (Stripe refuses the fake one), then drives the licence
 * through **signed Connect webhook events** exactly as Stripe would deliver
 * them: `checkout.session.completed` grants it, `charge.refunded` ends it.
 *
 * Needs `PLATFORM_OPERATOR_EMAILS=@…` (as the suspension suite) and
 * `STRIPE_CONNECT_WEBHOOK_SECRET` (as the renewal suite); skips without.
 */
const OPERATOR_DOMAIN = (process.env.PLATFORM_OPERATOR_EMAILS ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .find((s) => s.startsWith("@"))
  ?.slice(1);
const CONNECT_SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const DESIGNER_ACCOUNT = `acct_markii_test_${Date.now()}`;

describe.skipIf(!OPERATOR_DOMAIN || !CONNECT_SECRET)("theme marketplace", () => {
  const designer = new Client();
  const buyer = new Client();
  const operator = new Client();
  const cleanup = new Cleanup();
  let designerOrg: string;
  let buyerOrg: string;
  let designerSite: number;
  let buyerSite: number;
  let buyerOtherSite: number;
  let listingId: number;
  let slug: string;
  let terms: string;

  const act = (c: Client, id: string, input: unknown) => c.post(`/api/actions/${id}`, input);
  const ok = async (c: Client, id: string, input: unknown) => {
    const res = await act(c, id, input);
    expect(res.status, `${id}: ${JSON.stringify(res.json)}`).toBe(200);
    return res.json;
  };
  const install = (siteId: number, opts: { dryRun?: boolean } = {}) =>
    buyer.post(`/api/marketplace/themes/${slug}/install${opts.dryRun ? "?dryRun=1" : ""}`, { siteId, acceptTerms: terms, discardUnpublished: true });

  /** A Connect event signed as Stripe signs it, for the designer's account. */
  async function connectEvent(type: string, object: Record<string, unknown>) {
    const body = JSON.stringify({ id: `evt_mkt_${Date.now()}_${Math.random().toString(36).slice(2)}`, type, created: Math.floor(Date.now() / 1000), livemode: false, account: DESIGNER_ACCOUNT, data: { object } });
    const ts = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", CONNECT_SECRET).update(`${ts}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${v1}` },
      body,
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  }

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
    buyerOtherSite = (await createTestStore(cleanup, "mktbuy2", { orgId: buyerOrg })).site.id;

    await ok(designer, "builder.startDesign", { siteId: designerSite });
    await ok(designer, "builder.setTheme", { siteId: designerSite, themeId: "noir" });
    await ok(designer, "builder.publish", { siteId: designerSite });
    terms = (await designer.get("/api/marketplace/terms")).json.version;
  }, 300_000);

  afterAll(async () => cleanup.run(), 120_000);

  it("publishes its terms: one store, the designer owns it, no AI training", async () => {
    const res = await fetch(`${BASE_URL}/api/marketplace/terms`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.version).toBe(terms);
    expect(body.buyerLicense).toMatch(/one store/i);
    expect(body.sellerTerms).toMatch(/train AI models/);
  });

  it("will not price a theme for a designer with no Stripe account to be paid into", async () => {
    const res = await act(designer, "marketplace.createListing", { siteId: designerSite, name: "Night Shop", licenceOptions: [{ stores: 1, priceMinor: 4900 }] });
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

  it("asks for the current seller terms, and shows buyers nothing before an operator approves", async () => {
    expect((await act(designer, "marketplace.submitListing", { listingId })).status).toBe(400);
    expect((await act(designer, "marketplace.submitListing", { listingId, acceptTerms: "2000-01-01" })).status).toBe(400);
    await ok(designer, "marketplace.submitListing", { listingId, acceptTerms: terms });
    expect((await act(designer, "marketplace.submitListing", { listingId, acceptTerms: terms })).status).toBe(409);
    const mine = (await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId);
    expect(mine).toMatchObject({ status: "pending", latestVersion: 1, listedVersion: null });
    expect(mine.versions[0]).toMatchObject({ version: 1, themeId: "noir" });

    const list = (await buyer.get("/api/marketplace/themes")).json.items.map((t: { slug: string }) => t.slug);
    expect(list).not.toContain(slug);
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).status).toBe(404);
    expect((await install(buyerSite)).status).toBe(404);
  });

  it("keeps review an operator's: a merchant is refused, a rejection needs a reason the designer sees", async () => {
    expect((await buyer.get("/api/me")).status).toBe(200);
    expect((await buyer.get("/api/admin/marketplace")).status).toBe(403);
    expect((await buyer.post(`/api/admin/marketplace/${listingId}/review`, { decision: "approve" })).status).toBe(403);

    const queue = (await operator.get("/api/admin/marketplace?status=pending")).json.items.map((l: { id: number }) => l.id);
    expect(queue).toContain(listingId);
    const detail = (await operator.get(`/api/admin/marketplace/${listingId}`)).json;
    expect(detail.latest).toMatchObject({ version: 1, themeId: "noir" });
    expect(detail.latest.packageUrl).toMatch(/^https?:\/\//);

    expect((await operator.post(`/api/admin/marketplace/${listingId}/review`, { decision: "reject" })).status).toBe(400);
    const rejected = await operator.post(`/api/admin/marketplace/${listingId}/review`, { decision: "reject", note: "Add a footer before listing." });
    expect(rejected.status, JSON.stringify(rejected.json)).toBe(200);
    const mine = (await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId);
    expect(mine).toMatchObject({ status: "rejected", reviewNote: "Add a footer before listing." });
    // The decision lands in the designer's own audit log, as Markii's.
    const [row] = await sql`select actor_type from action_invocations where action_id = 'platform.reviewListing' and org_id = ${designerOrg} order by id desc limit 1`;
    expect(row?.actor_type).toBe("operator");
  });

  it("lists an approved version, and another org installs it into a draft, with the terms accepted", async () => {
    await ok(designer, "marketplace.submitListing", { listingId, acceptTerms: terms });
    const approved = await operator.post(`/api/admin/marketplace/${listingId}/review`, { decision: "approve" });
    expect(approved.status, JSON.stringify(approved.json)).toBe(200);
    expect(approved.json.result).toMatchObject({ status: "listed", listedVersion: 2 });

    const theme = (await buyer.get(`/api/marketplace/themes/${slug}`)).json;
    expect(theme).toMatchObject({ slug, free: true, owned: true, yours: false, version: 2, themeId: "noir", licensedSiteIds: [] });

    const noTerms = await buyer.post(`/api/marketplace/themes/${slug}/install?dryRun=1`, { siteId: buyerSite });
    expect(noTerms.status).toBe(400);
    const dry = await install(buyerSite, { dryRun: true });
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    const installed = await install(buyerSite);
    expect(installed.status, JSON.stringify(installed.json)).toBe(200);
    expect(installed.json.result.theme).toMatchObject({ slug, version: 2 });
    expect(installed.json.result.licence).toBeNull();
    expect((await buyer.get(`/api/builder/sites/${buyerSite}`)).json.themeId).toBe("noir");
    // A draft edit only — the buyer's storefront is unchanged until they publish.
    const [site] = await sql`select theme_id from sites where id = ${buyerSite}`;
    expect(site.theme_id).not.toBe("noir");
    // The audit row records which terms the buyer agreed to.
    const [row] = await sql`select input from action_invocations where action_id = 'marketplace.installTheme' and org_id = ${buyerOrg} order by id desc limit 1`;
    expect(row.input).toMatchObject({ slug, acceptTerms: terms });
    // A free theme installs on any store.
    expect((await install(buyerOtherSite, { dryRun: true })).status).toBe(200);
  });

  it("prices a theme in the designer's own tiers, and charges a tier on the designer's own account", async () => {
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_mkt_${Date.now()}`}, ${designerOrg}, 'stripe', 'connected', ${sql.json({ accountId: DESIGNER_ACCOUNT })})`;
    expect((await act(designer, "marketplace.updateListing", { listingId, licenceOptions: [{ stores: 1, priceMinor: 0 }] })).status).toBe(400);
    const priced = await ok(designer, "marketplace.updateListing", {
      listingId,
      licenceOptions: [{ stores: null, priceMinor: 19900 }, { stores: 1, priceMinor: 4900 }],
    });
    expect(priced.result.licenceOptions).toEqual([{ stores: 1, priceMinor: 4900 }, { stores: null, priceMinor: 19900 }]);
    expect(priced.result.priceMinor).toBe(4900);
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).json).toMatchObject({ free: false, owned: false, priceMinor: 4900 });

    expect((await install(buyerSite, { dryRun: true })).json.error.details.reason).toBe("not_owned");
    expect((await act(buyer, "marketplace.buyTheme", { listingId, stores: 1 })).status).toBe(400);
    expect((await act(buyer, "marketplace.buyTheme", { listingId, stores: 2, acceptTerms: terms })).json.error.details.reason).toBe("no_such_option");
    // Stripe is asked on the designer's (fake) account and refuses it: the request never went to Markii's own.
    const buy = await act(buyer, "marketplace.buyTheme", { listingId, stores: 1, acceptTerms: terms });
    expect(buy.status).toBe(502);
    const [none] = await sql`select count(*)::int as n from theme_purchases where listing_id = ${listingId}`;
    expect(none.n).toBe(0);
  });

  it("grants a licence when Stripe says the checkout is paid — never before — and fills it as stores install", async () => {
    const [purchase] = await sql`insert into theme_purchases (listing_id, buyer_org_id, store_limit, version, price_minor, currency, seller_account_id, checkout_session_id, status, created_by)
      values (${listingId}, ${buyerOrg}, 1, 2, 4900, 'USD', ${DESIGNER_ACCOUNT}, ${`cs_test_${Date.now()}`}, 'pending', 'test') returning id, checkout_session_id`;

    const unpaid = await connectEvent("checkout.session.completed", { id: purchase.checkout_session_id, payment_status: "unpaid", payment_intent: null });
    expect(unpaid.status).toBe(200);
    expect((await sql`select status from theme_purchases where id = ${purchase.id}`)[0].status).toBe("pending");
    expect((await install(buyerSite, { dryRun: true })).json.error.details.reason).toBe("not_owned");

    const paid = await connectEvent("checkout.session.completed", { id: purchase.checkout_session_id, payment_status: "paid", payment_intent: "pi_mkt_test_1" });
    expect(paid.status).toBe(200);
    const [row] = await sql`select status, payment_intent_id from theme_purchases where id = ${purchase.id}`;
    expect(row).toMatchObject({ status: "paid", payment_intent_id: "pi_mkt_test_1" });

    // The buyer's return finds it already paid, and agrees.
    expect((await ok(buyer, "marketplace.confirmPurchase", { purchaseId: purchase.id })).result.status).toBe("paid");

    // A one-store licence: the first store installs and takes the place, the second is refused.
    const first = await install(buyerSite);
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.result.licence).toMatchObject({ purchaseId: purchase.id, stores: 1, siteId: buyerSite, added: true });
    expect((await install(buyerSite, { dryRun: true })).json.result.licence).toMatchObject({ added: false });
    const full = await install(buyerOtherSite, { dryRun: true });
    expect(full.status).toBe(409);
    expect(full.json.error.details.reason).toBe("licence_full");
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).json).toMatchObject({
      owned: true,
      licensedSiteIds: [buyerSite],
      licences: [{ purchaseId: purchase.id, stores: 1, siteIds: [buyerSite], placesLeft: 0 }],
    });
    expect((await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId).sales).toBe(1);
  });

  it("ends the licence on a full refund made in the designer's own Stripe — and not on a partial one", async () => {
    const partial = await connectEvent("charge.refunded", { id: "ch_mkt_1", payment_intent: "pi_mkt_test_1", amount_refunded: 1000, currency: "usd" });
    expect(partial.status).toBe(200);
    expect((await sql`select status from theme_purchases where payment_intent_id = 'pi_mkt_test_1'`)[0].status).toBe("paid");

    const full = await connectEvent("charge.refunded", { id: "ch_mkt_1", payment_intent: "pi_mkt_test_1", amount_refunded: 4900, currency: "usd" });
    expect(full.status).toBe(200);
    expect((await sql`select status from theme_purchases where payment_intent_id = 'pi_mkt_test_1'`)[0].status).toBe("refunded");
    expect((await install(buyerSite, { dryRun: true })).json.error.details.reason).toBe("not_owned");
  });

  it("frees a place when a store is deleted, keeps a licence after a withdrawal, and stops every install after a takedown", async () => {
    const [licence] = await sql`insert into theme_purchases (listing_id, buyer_org_id, store_limit, version, price_minor, currency, seller_account_id, status, created_by, paid_at)
      values (${listingId}, ${buyerOrg}, 1, 2, 4900, 'USD', ${DESIGNER_ACCOUNT}, 'paid', 'test', now()) returning id`;
    const doomed = (await createTestStore(cleanup, "mktgone", { orgId: buyerOrg })).site.id;
    expect((await install(doomed)).json.result.licence).toMatchObject({ purchaseId: licence.id, added: true });
    expect((await install(buyerOtherSite, { dryRun: true })).json.error.details.reason).toBe("licence_full");
    await sql`delete from sites where id = ${doomed}`;
    const moved = await install(buyerOtherSite);
    expect(moved.status, JSON.stringify(moved.json)).toBe(200);
    expect(moved.json.result.licence).toMatchObject({ purchaseId: licence.id, siteId: buyerOtherSite, added: true });

    await ok(designer, "marketplace.withdrawListing", { listingId });
    expect((await buyer.get(`/api/marketplace/themes/${slug}`)).status).toBe(200);
    expect((await install(buyerOtherSite, { dryRun: true })).status).toBe(200);

    const down = await operator.post(`/api/admin/marketplace/${listingId}/delist`, { reason: "Image rights complaint." });
    expect(down.status, JSON.stringify(down.json)).toBe(200);
    const refused = await install(buyerOtherSite, { dryRun: true });
    expect(refused.status).toBe(409);
    expect(refused.json.error.details.reason).toBe("delisted");
    expect((await designer.get("/api/marketplace/listings")).json.items.find((l: { id: number }) => l.id === listingId)).toMatchObject({
      status: "delisted",
      reviewNote: "Image rights complaint.",
    });
  });
});
