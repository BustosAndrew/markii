import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PRIVATE_BUCKET, PUBLIC_BUCKET, downloadFile, downloadName, isStorageConfigured, publicMediaPathOf, publicMediaUrl, signedDownloadUrl, soldFilePath, uploadFile,
} from "./blob";

afterEach(() => vi.unstubAllEnvs());

/** Every variable that could configure a store, cleared so the machine's own never decide a test. */
function env(values: Record<string, string> = {}) {
  for (const name of [
    "PUBLIC_BLOB_READ_WRITE_TOKEN", "PRIVATE_BLOB_READ_WRITE_TOKEN", "PUBLIC_BLOB_STORE_ID", "PRIVATE_BLOB_STORE_ID", "BLOB_READ_WRITE_TOKEN",
    "BLOB_STORE_ID", "VERCEL", "VERCEL_OIDC_TOKEN", "VERCEL_BLOB_API_URL", "NEXT_PUBLIC_VERCEL_BLOB_API_URL",
  ]) vi.stubEnv(name, values[name] ?? "");
}

describe("which store is connected", () => {
  it("needs each store's own key", async () => {
    env({ PUBLIC_BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_AbC123_secret" });
    expect([isStorageConfigured(PUBLIC_BUCKET), isStorageConfigured(PRIVATE_BUCKET)]).toEqual([true, false]);
    // Never falls through to the public store's key: a sold file would land where anyone can read it.
    const put = await uploadFile({ bucket: PRIVATE_BUCKET, path: "a", body: Buffer.from("x"), contentType: "text/plain" });
    expect(put).toMatchObject({ ok: false, code: "configuration_required" });
    expect(await signedDownloadUrl({ path: "a" })).toMatchObject({ ok: false, code: "configuration_required" });
    expect(await downloadFile(PRIVATE_BUCKET, "a")).toMatchObject({ ok: false, code: "configuration_required" });
  });

  it("ignores Vercel's unprefixed names, which cannot say which store they mean", () => {
    env({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_AbC123_secret", BLOB_STORE_ID: "store_AbC123", VERCEL: "1" });
    expect([isStorageConfigured(PUBLIC_BUCKET), isStorageConfigured(PRIVATE_BUCKET)]).toEqual([false, false]);
  });

  it("takes a store id alone only where Vercel supplies the identity", () => {
    env({ PRIVATE_BLOB_STORE_ID: "store_AbC123" });
    expect(isStorageConfigured(PRIVATE_BUCKET)).toBe(false);
    env({ PRIVATE_BLOB_STORE_ID: "store_AbC123", VERCEL: "1" });
    expect(isStorageConfigured(PRIVATE_BUCKET)).toBe(true);
  });
});

describe("public addresses", () => {
  it("round-trips a path, and recognises only our own public store", () => {
    env({ PUBLIC_BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_AbC123_secret" });
    const url = publicMediaUrl("org_1/a b.png")!;
    expect(url).toBe("https://abc123.public.blob.vercel-storage.com/org_1/a%20b.png");
    expect(publicMediaPathOf(`${url}?v=2`)).toBe("org_1/a b.png");
    for (const other of [
      "https://zzz.public.blob.vercel-storage.com/org_1/a.png",
      "https://abc123.private.blob.vercel-storage.com/org_1/a.png",
      "https://abc123.public.blob.vercel-storage.com.evil.test/org_1/a.png",
      "https://abc123.public.blob.vercel-storage.com/org_1/..%2Forg_2/a.png",
      "https://abc123.public.blob.vercel-storage.com/",
      "/icon.svg",
    ]) expect(publicMediaPathOf(other), other).toBeNull();
  });

  it("has none when the store is not connected", () => {
    env();
    expect(publicMediaUrl("a.png")).toBeNull();
    expect(publicMediaPathOf("https://abc123.public.blob.vercel-storage.com/a.png")).toBeNull();
  });
});

describe("the name a download is saved under", () => {
  it.each([
    ["course.zip", "course.zip"],
    ["Übung Teil 1.pdf", "Ubung-Teil-1.pdf"],
    ["My File (final) v2.tar.gz", "My-File-final-v2.tar.gz"],
    ["写真.jpg", "download.jpg"],
    ["../../etc/passwd", "etc-passwd"],
    ["a/b\\c.txt", "a-b-c.txt"],
    [".env", "env"],
    ["", "download"],
    ["???", "download"],
    [`${"x".repeat(300)}.pdf`, `${"x".repeat(120)}.pdf`],
  ])("%s → %s", (name, saved) => expect(downloadName(name)).toBe(saved));

  it("sits under the org and a random id, so equal names never collide", () => {
    const [a, b] = [soldFilePath("org_1", "course.zip"), soldFilePath("org_1", "course.zip")];
    expect(a).toMatch(/^org_1\/files\/[0-9a-f-]{36}\/course\.zip$/);
    expect(a).not.toBe(b);
  });
});
