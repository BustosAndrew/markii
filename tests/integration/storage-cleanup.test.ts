import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIVATE_BUCKET, PUBLIC_BUCKET, deleteFolder, fileInfo, publicMediaUrl, uploadFile, type Bucket } from "@/lib/storage/blob";
import { cleanStorage } from "@/lib/storage/cleanup";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Deleting stored files nothing uses (§25, D71). A wrong deletion loses a
 * merchant's photo for good, so most of this is about what stays.
 *
 * The clock is moved rather than the files: storage dates a file itself.
 */
describe("cleaning up unused storage", () => {
  const cleanup = new Cleanup();
  const DAY = 24 * 60 * 60 * 1000;
  const later = (days: number) => new Date(Date.now() + days * DAY);
  let orgId: string;
  let siteId: number;

  const put = async (bucket: Bucket, rest: string) => {
    const path = `${orgId}/${rest}`;
    const res = await uploadFile({ bucket, path, body: Buffer.from(rest), contentType: "image/png" });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    return path;
  };
  const photo = () => put(PUBLIC_BUCKET, `${randomUUID()}.png`);
  const exists = async (bucket: Bucket, path: string) => (await fileInfo(bucket, path)).ok;
  const clean = async (days: number, opts = {}) => {
    const results = await cleanStorage(later(days), { orgId, ...opts });
    for (const r of results) expect(r).toMatchObject({ finished: true });
    return Object.fromEntries(results.map((r) => [r.bucket, r]));
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "storage");
    orgId = store.orgId;
    siteId = store.site.id;
  }, 60_000);

  afterAll(async () => {
    for (const bucket of [PUBLIC_BUCKET, PRIVATE_BUCKET] as const) await deleteFolder(bucket, `${orgId}/`);
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await sql`delete from digital_assets where org_id = ${orgId}`;
    await cleanup.run();
  }, 60_000);

  it("deletes a photo nothing uses after 30 days, and keeps one that is used", async () => {
    const [loose, onCategory, inCss] = [await photo(), await photo(), await photo()];
    const imported = await put(PUBLIC_BUCKET, `product-photos/${createHash("sha256").update(randomUUID()).digest("hex")}.png`);
    await sql`insert into categories (site_id, name, slug, image_url) values (${siteId}, 'Mugs', 'mugs', ${publicMediaUrl(onCategory)})`;
    // A place no list of image columns would name: a stylesheet, with the address in capitals.
    await sql`insert into site_designs (site_id, draft_theme_id, draft_custom_css) values (${siteId}, 'studio', ${`a{background:url(${publicMediaUrl(inCss)!.toUpperCase()})}`})
      on conflict (site_id) do update set draft_custom_css = excluded.draft_custom_css`;

    expect((await clean(29))[PUBLIC_BUCKET]).toMatchObject({ checked: 0, deleted: 0 });
    expect((await clean(31, { dryRun: true }))[PUBLIC_BUCKET]).toMatchObject({ checked: 4, deleted: 2 });
    expect(await exists(PUBLIC_BUCKET, loose)).toBe(true);

    expect((await clean(31))[PUBLIC_BUCKET]).toMatchObject({ checked: 4, deleted: 2 });
    expect(await Promise.all([loose, imported, onCategory, inCss].map((p) => exists(PUBLIC_BUCKET, p)))).toEqual([false, false, true, true]);
  });

  it("keeps a photo a recent change could still be undone to", async () => {
    const removed = await photo();
    await sql`insert into action_invocations (id, action_id, actor_type, actor_id, org_id, risk_tier, input, diff, ok, occurred_at)
      values (${`inv_${randomUUID()}`}, 'catalog.updateProduct', 'user', 'test', ${orgId}, 'low', '{}'::jsonb,
        ${sql.json([{ entity: "product", entityId: 1, path: "images", before: [publicMediaUrl(removed)], after: [] }])}, true, ${later(20).toISOString()})`;
    await clean(31);
    expect(await exists(PUBLIC_BUCKET, removed)).toBe(true);
    await clean(51);
    expect(await exists(PUBLIC_BUCKET, removed)).toBe(false);
  });

  it("deletes old exports and sold files no row holds, and leaves what it does not recognize", async () => {
    const sold = await put(PRIVATE_BUCKET, `files/${randomUUID()}/course.zip`);
    const lost = await put(PRIVATE_BUCKET, `files/${randomUUID()}/course.zip`);
    const exported = await put(PRIVATE_BUCKET, `store-exports/${siteId}/a-store.zip`);
    const odd = await put(PRIVATE_BUCKET, "something-new/a.zip");
    await sql`insert into digital_assets (org_id, site_id, storage_path, file_name, content_type, size_bytes)
      values (${orgId}, ${siteId}, ${sold}, 'course.zip', 'application/zip', 10)`;

    expect((await clean(1))[PRIVATE_BUCKET]).toMatchObject({ checked: 0, deleted: 0 });
    expect((await clean(3))[PRIVATE_BUCKET]).toMatchObject({ checked: 4, deleted: 2, unrecognized: 1 });
    expect(await Promise.all([sold, lost, exported, odd].map((p) => exists(PRIVATE_BUCKET, p)))).toEqual([true, false, false, true]);
  });

  it("never touches the folder of an organization this database does not have", async () => {
    const stranger = `org_${randomUUID()}`;
    const path = `${stranger}/${randomUUID()}.png`;
    await uploadFile({ bucket: PUBLIC_BUCKET, path, body: Buffer.from("x"), contentType: "image/png" });
    try {
      const [, pub] = await cleanStorage(later(90), { orgId: stranger });
      expect(pub).toMatchObject({ checked: 1, deleted: 0, unrecognized: 1 });
      expect(await exists(PUBLIC_BUCKET, path)).toBe(true);
    } finally {
      await deleteFolder(PUBLIC_BUCKET, `${stranger}/`);
    }
  });

  it("refuses a caller without the cron secret", async () => {
    expect((await fetch(`${BASE_URL}/api/cron/storage-cleanup?orgId=${orgId}`)).status).toBe(401);
  });
});
