/**
 * Tries both file stores for real (§18.8, D62).
 *
 * Run: `pnpm storage:check`, after connecting the stores or changing a key.
 *
 * Writes one small file to each store, reads it the ways the app does, and
 * deletes it. **The private store answering an unsigned request is a hard
 * failure**: it would mean every file a merchant sells is free to anyone with
 * the address, and every download limit in §18.8 is decoration. It also proves
 * the two things that live only in Vercel's behaviour, not in our code — that
 * a download is saved under the merchant's file name, and that permission to
 * upload stops at the size it was given for.
 *
 * Nothing is created here: a store's public or private access is chosen when it
 * is made in Vercel and never changes.
 */
import {
  PRIVATE_BUCKET, PUBLIC_BUCKET, deleteFile, fileInfo, isStorageConfigured, permitUpload, publicMediaUrl, signedDownloadUrl, soldFilePath, uploadFile,
  type Bucket,
} from "../lib/storage/blob";
import { ENV_PREFIX } from "../lib/storage/buckets";

let failed = false;
function check(ok: boolean, label: string, detail = "") {
  if (!ok) failed = true;
  console.log(`  ${ok ? "✔" : "✖"} ${label}${ok || !detail ? "" : ` — ${detail}`}`);
}

async function checkStore(bucket: Bucket) {
  console.log(`${bucket} store`);
  if (!isStorageConfigured(bucket)) {
    check(false, "connected", `set ${ENV_PREFIX[bucket]}_READ_WRITE_TOKEN (or, on Vercel, ${ENV_PREFIX[bucket]}_STORE_ID)`);
    return;
  }
  const org = "storage-check";
  const text = `written by pnpm storage:check at ${new Date().toISOString()}`;
  const path = soldFilePath(org, "Übung Teil 1.txt");
  const sent = soldFilePath(org, "sent.bin");
  try {
    const put = await uploadFile({ bucket, path, body: Buffer.from(text), contentType: "text/plain" });
    check(put.ok, "stores a file", put.ok ? "" : put.message);
    if (!put.ok) return;

    const again = await uploadFile({ bucket, path, body: Buffer.from("other"), contentType: "text/plain" });
    check(!again.ok && again.code === "already_exists", "refuses to replace a file by accident", again.ok ? "it was replaced" : again.code);
    const info = await fileInfo(bucket, path);
    check(info.ok && info.bytes === text.length, "reports its size", JSON.stringify(info));

    if (bucket === PUBLIC_BUCKET) {
      const res = await fetch(publicMediaUrl(path)!);
      check(res.ok && (await res.text()) === text, "serves it at its public address", `answered ${res.status}`);
    } else {
      const link = await signedDownloadUrl({ path });
      check(link.ok, "signs a download link", link.ok ? "" : link.message);
      if (link.ok) {
        const res = await fetch(link.url);
        check(res.ok && (await res.text()) === text, "serves it through the link", `answered ${res.status}`);
        const name = res.headers.get("content-disposition") ?? "";
        check(name.startsWith("attachment") && name.includes("Ubung-Teil-1.txt"), "saves it under the file's own name", name || "no name sent");
        const open = await fetch(link.url.split("?")[0]);
        check(!open.ok, "REFUSES the same address without the link's signature", "this store is public: sold files would be free to anyone");
      }
    }

    const permit = await permitUpload({ bucket, path: sent, maxBytes: 8, ttlSeconds: 60 });
    check(permit.ok, "permits a browser upload", permit.ok ? "" : permit.message);
    if (permit.ok) {
      const send = (bytes: number) => fetch(permit.url, { method: "PUT", body: new Uint8Array(bytes), headers: { "content-type": "application/octet-stream" } });
      const over = await send(64);
      check(!over.ok, "refuses one over its permitted size", `answered ${over.status}`);
      const within = await send(8);
      check(within.ok, "accepts one within it", `answered ${within.status} ${within.ok ? "" : await within.text()}`);
    }
  } finally {
    await deleteFile(bucket, path);
    await deleteFile(bucket, sent);
  }
  const gone = await fileInfo(bucket, path);
  check(!gone.ok && gone.code === "not_found", "deletes it");
}

async function main() {
  for (const bucket of [PUBLIC_BUCKET, PRIVATE_BUCKET] as const) await checkStore(bucket);
  console.log(failed ? "✖ file storage is not ready" : "✔ file storage is ready");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("storage check failed:", e);
  process.exit(1);
});
