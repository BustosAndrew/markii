import { randomUUID } from "node:crypto";
import { uploadPresigned } from "@vercel/blob/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { sweepUploads } from "@/lib/commerce/file-uploads";
import { PRIVATE_BUCKET, PUBLIC_BUCKET, deleteFile, downloadFile, fileInfo, publicMediaPathOf, signedDownloadUrl } from "@/lib/storage/blob";
import { Cleanup, Client, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Uploading straight to storage (§18.8, D62): the files too big to pass through
 * a route, which on Vercel is anything over 4.5 MB.
 *
 * What only the real exchange shows: that the permission Markii issues is one
 * the store accepts, that what is recorded is what arrived, and that a file
 * nobody claims does not stay. Driven through `uploadPresigned`, the same SDK
 * call the dashboard makes, against `pnpm blob:local` or real stores.
 *
 * API tokens written straight to the database, so no sign-up is needed.
 */
describe("uploads straight to storage", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const paths: string[] = [];
  const GB = 1024 ** 3;
  let orgId: string;
  let siteId: number;
  let otherSiteId: number;
  let admin: string;
  let viewer: string;
  let scoped: string;
  let stranger: string;

  const mint = async (org: string, role: string, storeIds: unknown = "all") => {
    const token = `mk_live_test${randomUUID()}`;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix, store_ids)
      values (${`tok_${randomUUID()}`}, ${org}, 'upload test', ${role}, ${hashToken(token)}, 'mk_live_test', ${sql.json(storeIds as never)})`;
    return token;
  };
  const call = (method: string, path: string, body: unknown, token = admin) =>
    client.call<any>(method, path, body, { authorization: `Bearer ${token}` });
  const start = async (body: Record<string, unknown>, token = admin) => {
    const res = await call("POST", "/api/digital-assets/uploads", { contentType: "application/zip", ...body }, token);
    if (res.json?.pathname) paths.push(res.json.pathname);
    return res;
  };
  const finish = (id: string, token = admin) => call("POST", `/api/digital-assets/uploads/${id}/finish`, {}, token);
  const cancel = (id: string, token = admin) => call("DELETE", `/api/digital-assets/uploads/${id}`, undefined, token);
  const send = (upload: { uploadId: string; pathname: string }, bytes: Buffer, pathname = upload.pathname) =>
    uploadPresigned(pathname, bytes, {
      access: "private",
      handleUploadUrl: `${BASE_URL}/api/digital-assets/uploads/${upload.uploadId}/permit`,
      headers: { authorization: `Bearer ${admin}` },
      contentType: "application/zip",
      multipart: true,
    });

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "uploads");
    ({ orgId } = store);
    siteId = store.site.id;
    otherSiteId = (await createTestStore(cleanup, "uploads-b", { orgId })).site.id;
    const elsewhere = await createTestStore(cleanup, "uploads-c");
    admin = await mint(orgId, "administrator");
    viewer = await mint(orgId, "viewer");
    scoped = await mint(orgId, "administrator", [otherSiteId]);
    stranger = await mint(elsewhere.orgId, "administrator");
  }, 120_000);

  afterAll(async () => {
    for (const path of paths) await deleteFile(PRIVATE_BUCKET, path);
    await sql`delete from digital_assets where org_id = ${orgId}`;
    await cleanup.run();
  }, 120_000);

  it("takes a file bigger than a route can, and records what arrived", async () => {
    const bytes = Buffer.alloc(9 * 1024 * 1024, 7);
    const up = await start({ fileName: "Übung Teil 1.zip", sizeBytes: bytes.length + 100, siteId, label: "Course" });
    expect(up.status, JSON.stringify(up.json)).toBe(201);

    const early = await finish(up.json.uploadId);
    expect(early.status).toBe(409);
    expect(early.json.error.details.reason).toBe("not_uploaded");

    await send(up.json, bytes);
    const done = await finish(up.json.uploadId);
    expect(done.status, JSON.stringify(done.json)).toBe(201);
    // Storage's size, not the 100 bytes more the browser claimed.
    expect(done.json).toMatchObject({ siteId, label: "Course", fileName: "Übung Teil 1.zip", sizeBytes: bytes.length });
    expect(done.json.usage.storageBytes).toBe(bytes.length);

    const link = await signedDownloadUrl({ path: done.json.storagePath });
    const file = await fetch(link.ok ? link.url : "");
    expect(file.headers.get("content-disposition")).toContain("Ubung-Teil-1.zip");
    expect(Buffer.from(await file.arrayBuffer()).equals(bytes)).toBe(true);

    // Lost the answer and asked again: the same file, not a second one.
    expect((await finish(up.json.uploadId)).json.id).toBe(done.json.id);
    expect(await sql`select 1 from file_uploads where id = ${up.json.uploadId}`).toHaveLength(0);
  });

  it("permits only the path that was checked", async () => {
    const up = await start({ fileName: "small.zip", sizeBytes: 10, siteId });
    await expect(send(up.json, Buffer.alloc(5, 1), `${orgId}/files/elsewhere/small.zip`)).rejects.toThrow();
    expect((await finish(up.json.uploadId)).status).toBe(409);
    expect((await cancel(up.json.uploadId)).status).toBe(204);
    expect((await finish(up.json.uploadId)).status).toBe(404);
  });

  it("refuses and deletes a file larger than was claimed, which storage lets through in parts", async () => {
    const up = await start({ fileName: "bigger.zip", sizeBytes: 10, siteId });
    await send(up.json, Buffer.alloc(5000, 1));
    const done = await finish(up.json.uploadId);
    expect(done.status).toBe(409);
    expect(done.json.error.details.reason).toBe("size_mismatch");
    expect(await fileInfo(PRIVATE_BUCKET, up.json.pathname)).toMatchObject({ ok: false, code: "not_found" });
    expect(await sql`select 1 from digital_assets where storage_path = ${up.json.pathname}`).toHaveLength(0);
  });

  it("refuses a file over the limit before any of it is sent", async () => {
    const over = await start({ fileName: "huge.zip", sizeBytes: 5 * GB + 1, siteId });
    expect(over.status).toBe(400);
    expect(over.json.error.message).toContain("5 GB");
  });

  it("counts uploads still arriving, and gives the room back when one is given up", async () => {
    // 10 GB on Starter, less the 9 MB stored above. Also past what a 32-bit column holds.
    const one = await start({ fileName: "one.zip", sizeBytes: 5 * GB, siteId });
    const two = await start({ fileName: "two.zip", sizeBytes: 4 * GB, siteId });
    expect([one.status, two.status]).toEqual([201, 201]);

    const three = await start({ fileName: "three.zip", sizeBytes: 3 * GB, siteId });
    expect(three.status).toBe(409);
    expect(three.json.error).toMatchObject({ code: "QUOTA_EXCEEDED", details: { arrivingBytes: 9 * GB } });
    // The small-file route counts them too.
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(10)]), "tiny.bin");
    form.set("siteId", String(siteId));
    expect((await fetch(`${BASE_URL}/api/digital-assets`, { method: "POST", body: form, headers: { authorization: `Bearer ${admin}` } })).status).toBe(201);

    // The same file again replaces the try before it rather than counting twice.
    const retry = await start({ fileName: "one.zip", sizeBytes: 5 * GB, siteId });
    expect(retry.status, JSON.stringify(retry.json)).toBe(201);
    expect((await finish(one.json.uploadId)).status).toBe(404);

    expect((await cancel(two.json.uploadId)).status).toBe(204);
    const fits = await start({ fileName: "three.zip", sizeBytes: 3 * GB, siteId });
    expect(fits.status).toBe(201);
    for (const u of [retry, fits]) await cancel(u.json.uploadId);
  });

  it("holds to the caller's role, organization and stores", async () => {
    const file = { fileName: "guarded.zip", sizeBytes: 10 };
    expect((await start({ ...file, siteId }, viewer)).status).toBe(403);
    expect((await start({ ...file, siteId }, stranger)).status).toBe(400);
    expect((await start({ ...file, siteId }, scoped)).status).toBe(400);
    // A file shared by every store, from someone who only has one.
    expect((await start(file, scoped)).status).toBe(403);
    expect((await start({ ...file, siteId: otherSiteId }, scoped)).status).toBe(201);

    const up = await start({ ...file, siteId });
    for (const token of [stranger, scoped]) {
      expect((await call("POST", `/api/digital-assets/uploads/${up.json.uploadId}/permit`, {}, token)).status).toBe(404);
      expect((await finish(up.json.uploadId, token)).status).toBe(404);
      await cancel(up.json.uploadId, token);
    }
    const [row] = await sql`select abandoned from file_uploads where id = ${up.json.uploadId}`;
    expect(row.abandoned).toBe(false);

    // And once it is a file, the retry answer does not hand it to them either.
    await send(up.json, Buffer.alloc(10, 1));
    expect((await finish(up.json.uploadId)).status).toBe(201);
    for (const token of [stranger, scoped]) expect((await finish(up.json.uploadId, token)).status).toBe(404);
  });

  it("deletes a file that arrived and was never claimed, but not before its time", async () => {
    const up = await start({ fileName: "forgotten.zip", sizeBytes: 64, siteId });
    await send(up.json, Buffer.alloc(64, 1));
    await cancel(up.json.uploadId);
    const [{ expires_at: expires }] = await sql`select expires_at from file_uploads where id = ${up.json.uploadId}`;
    const exists = async () => (await fileInfo(PRIVATE_BUCKET, up.json.pathname)).ok;

    await sweepUploads(new Date());
    expect(await exists()).toBe(true);
    await sweepUploads(new Date(expires.getTime() + 1000));
    expect(await exists()).toBe(false);
    expect(await sql`select 1 from file_uploads where id = ${up.json.uploadId}`).toHaveLength(0);
  });

  it("sends a photo too big for a route straight to the public store", async () => {
    const bytes = Buffer.alloc(4.8 * 1024 * 1024, 3);
    const slot = await call("POST", "/api/uploads/direct", { contentType: "image/png", sizeBytes: bytes.length });
    expect(slot.status, JSON.stringify(slot.json)).toBe(201);
    const put = await fetch(slot.json.uploadUrl, { method: slot.json.method, headers: slot.json.headers, body: bytes });
    expect(put.status, await put.text()).toBe(200);
    const path = publicMediaPathOf(slot.json.url)!;
    expect(path.startsWith(`${orgId}/`)).toBe(true);
    const got = await downloadFile(PUBLIC_BUCKET, path);
    expect(got.ok && got.bytes.length).toBe(bytes.length);
    await deleteFile(PUBLIC_BUCKET, path);

    for (const bad of [{ contentType: "image/svg+xml", sizeBytes: 10 }, { contentType: "image/png", sizeBytes: 5 * 1024 * 1024 + 1 }]) {
      expect((await call("POST", "/api/uploads/direct", bad)).status).toBe(400);
    }
    expect((await call("POST", "/api/uploads/direct", { contentType: "image/png", sizeBytes: 10 }, viewer)).status).toBe(403);
  });
});
