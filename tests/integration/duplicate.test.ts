import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * Copying a product or a category (D145). A copy went on sale at once with its
 * options, files and membership settings missing: a copied download delivered
 * nothing, and a copy of a members-only product was open to everyone.
 */
describe("duplicating", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  let slug: string;
  let siteId: number;
  let otherSiteId: number;
  let categoryId: number;
  let tierId: number;
  let original: number;
  let addOn: number;
  let shared: number;
  let own: number;

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "duplicate");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "duplicate", { orgId });
    slug = store.slug;
    siteId = store.site.id;
    otherSiteId = (await createTestStore(cleanup, "duplicate-other", { orgId })).site.id;
    original = store.products[0].id;
    addOn = store.products[1].id;

    const [cat] = await sql`insert into categories (site_id, name, slug) values (${siteId}, 'Courses', 'courses') returning id`;
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Insiders', 'insiders') returning id`;
    [categoryId, tierId] = [cat.id, tier.id];
    await sql`update products set category_id = ${categoryId}, sku = 'COURSE', requires_tier_id = ${tierId}, grants_tier_id = ${tierId},
      grants_duration_days = 30, download_limit = 3, download_expiry_days = 14,
      add_ons = ${sql.json([{ productId: addOn, mandatory: true }])} where id = ${original}`;
    const made = await merchant.invoke("catalog.setProductOptions", {
      productId: original,
      options: [{ name: "Format", position: 0, values: ["PDF", "Print", "Audio"] }],
      initialValues: [
        { optionValues: { Format: "PDF" }, priceMinor: 900, sku: "C-PDF", stock: 5 },
        { optionValues: { Format: "Print" }, priceMinor: 2900, compareAtMinor: 3500, stock: 2 },
      ],
    });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    // One that is no longer offered, which a copy must not bring back.
    await merchant.invoke("catalog.setProductOptions", { productId: original, options: [{ name: "Format", position: 0, values: ["PDF", "Print"] }] });
    await sql`update variants set inventory_policy = 'continue', cost_minor = 111 where product_id = ${original} and sku = 'C-PDF'`;

    const file = async (name: string, site: number | null) =>
      (await sql`insert into digital_assets (org_id, site_id, storage_path, file_name, content_type, size_bytes)
        values (${orgId}, ${site}, ${`${orgId}/files/${name}-${store.slug}`}, ${name}, 'text/plain', 5) returning id`)[0].id as number;
    [shared, own] = [await file("shared.pdf", null), await file("own.pdf", siteId)];
    const [pdf] = await sql`select id from variants where product_id = ${original} and sku = 'C-PDF'`;
    const [audio] = await sql`select id from variants where product_id = ${original} and archived_at is not null`;
    await sql`insert into product_digital_assets (product_id, variant_id, asset_id, position)
      values (${original}, null, ${shared}, 0), (${original}, ${pdf.id}, ${own}, 1), (${original}, ${audio.id}, ${own}, 2)`;
    await sql`insert into licence_keys (org_id, product_id, key) values (${orgId}, ${original}, ${`K-${store.slug}`})`;
  }, 60_000);
  afterAll(() => cleanup.run(), 60_000);

  const files = (productId: number) =>
    sql`select a.file_name, v.title from product_digital_assets p join digital_assets a on a.id = p.asset_id
      left join variants v on v.id = p.variant_id where p.product_id = ${productId} order by p.position`;

  it("copies everything the original sells, and keeps the copy off sale", async () => {
    const res = await merchant.post(`/api/products/${original}/duplicate`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const copy = res.json;
    expect(copy).toMatchObject({
      enabled: false, slug: "test-product-one-copy", sku: null, categoryId, requiresTierId: tierId, grantsTierId: tierId,
      grantsDurationDays: 30, downloadLimit: 3, downloadExpiryDays: 14, availableStock: 7, licenceKeys: { total: 0 },
      notCopied: ["licence_keys"],
    });
    expect(copy.addOns).toMatchObject([{ productId: addOn, mandatory: true }]);

    const matrix = (await merchant.get(`/api/products/${copy.id}/variants`)).json;
    expect(matrix.options).toMatchObject([{ name: "Format", values: ["PDF", "Print"] }]);
    const rows = await sql`select title, price_minor, compare_at_minor, cost_minor, sku, inventory_policy, archived_at,
        (select sum(available_delta)::int from inventory_ledger l where l.variant_id = v.id) as stock
      from variants v where product_id = ${copy.id} order by position`;
    expect(rows).toEqual([
      { title: "PDF", price_minor: 900, compare_at_minor: null, cost_minor: 111, sku: null, inventory_policy: "continue", archived_at: null, stock: 5 },
      { title: "Print", price_minor: 2900, compare_at_minor: 3500, cost_minor: null, sku: null, inventory_policy: "deny", archived_at: null, stock: 2 },
    ]);
    expect(await files(copy.id)).toEqual([{ file_name: "shared.pdf", title: null }, { file_name: "own.pdf", title: "PDF" }]);

    // Off sale, so there is no page for it until it is turned on.
    expect((await merchant.getRaw(`/_sites/${slug}/p/${copy.slug}`)).status).toBe(404);
    expect((await merchant.patch(`/api/products/${copy.id}`, { enabled: true })).status).toBe(200);
    expect((await merchant.getRaw(`/_sites/${slug}/p/${copy.slug}`)).status).toBe(200);
    await sql`delete from products where id = ${copy.id}`;
  });

  it("says what another store's copy goes without", async () => {
    const { json: copy, status } = await merchant.post(`/api/products/${original}/duplicate`, { siteId: otherSiteId });
    expect(status, JSON.stringify(copy)).toBe(201);
    expect(copy).toMatchObject({ siteId: otherSiteId, enabled: false, requiresTierId: null, grantsTierId: null, categoryId: null, addOns: [], availableStock: 7 });
    expect([...copy.notCopied].sort()).toEqual(["files", "licence_keys", "membership", "related_products"]);
    expect(await files(copy.id)).toEqual([{ file_name: "shared.pdf", title: null }]);
  });

  it("copies a category hidden, with each product whole and off sale", async () => {
    const { json: copy, status } = await merchant.post(`/api/categories/${categoryId}/duplicate`, {});
    expect(status, JSON.stringify(copy)).toBe(201);
    expect(copy).toMatchObject({ enabled: false, slug: "courses-copy", notCopied: ["licence_keys"] });
    const inIt = await sql`select id, enabled, requires_tier_id from products where category_id = ${copy.id}`;
    expect(inIt).toMatchObject([{ enabled: false, requires_tier_id: tierId }]);
    expect(await files(inIt[0].id)).toHaveLength(2);
    expect((await sql`select count(*)::int as n from variants where product_id = ${inIt[0].id}`)[0].n).toBe(2);
  });

  it("changes nothing on a dry run", async () => {
    const count = async () => (await sql`select count(*)::int as n from products where site_id = ${siteId}`)[0].n;
    const before = await count();
    const res = await merchant.post("/api/actions/catalog.duplicateProduct?dryRun=1", { productId: original });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(await count()).toBe(before);
  });
});
