import { BlobNotFoundError, del, head, issueSignedToken, list, presignUrl, put } from "@vercel/blob";
import { ENV_PREFIX, PRIVATE_BUCKET, PUBLIC_BUCKET, type Bucket } from "./buckets";

export { PRIVATE_BUCKET, PUBLIC_BUCKET, type Bucket } from "./buckets";

/**
 * Vercel Blob (D62), one public store and one private — `./buckets` says what
 * belongs in each and why the split matters.
 *
 * **Nothing here may be imported from a client component.** The credentials
 * open every file on the platform. App code imports `@/lib/storage`, which
 * carries the `server-only` guard.
 *
 * Files are **never proxied through a route handler** (G5): a download is a
 * redirect to a signed link, and a large upload goes from the browser straight
 * to the store. A function accepts a 4.5 MB request body at most, and streaming
 * a file back out of one pays for the transfer twice.
 */

/** How long a download link lives. Long enough to click, short enough to be useless if shared. */
export const SIGNED_URL_TTL_SECONDS = 5 * 60;

/** The SDK retries for minutes by default; a request handler has to answer before that. */
const CONTROL_TIMEOUT_MS = 15_000;
const TRANSFER_TIMEOUT_MS = 120_000;

/** Past this a single `PUT` is fragile, and Vercel's advice is to send it in parts. */
const MULTIPART_FROM_BYTES = 100 * 1024 * 1024;

export type StorageUnavailable = {
  ok: false;
  code: "configuration_required";
  message: string;
  resolution: string;
};

function unavailable(): StorageUnavailable {
  return {
    ok: false,
    code: "configuration_required",
    message: "File storage is not configured.",
    resolution:
      "File storage is not configured on this deployment. Contact your Markii admin.",
  };
}

type Credentials = { storeId: string; token?: string };

/**
 * One store's credentials, or null when it is not connected.
 *
 * A read-write token works anywhere. Without one, the store id is enough on
 * Vercel, where the SDK pairs it with the deployment's own short-lived identity
 * (OIDC); off Vercel that identity is absent, so an id alone is not configured.
 *
 * Null rather than a throw at import time, so `next build` works on an
 * unconfigured checkout. Callers report *configuration required* and never
 * invent an address.
 */
function credentials(bucket: Bucket): Credentials | null {
  const env = (name: string) => process.env[`${ENV_PREFIX[bucket]}_${name}`]?.trim() || undefined;
  const token = env("READ_WRITE_TOKEN");
  if (token) {
    // vercel_blob_rw_{storeId}_{secret}
    const storeId = token.split("_")[3];
    return storeId ? { storeId, token } : null;
  }
  const storeId = env("STORE_ID")?.replace(/^store_/, "");
  return storeId && (process.env.VERCEL || process.env.VERCEL_OIDC_TOKEN) ? { storeId } : null;
}

export function isStorageConfigured(bucket: Bucket): boolean {
  return credentials(bucket) !== null;
}

const control = () => ({ abortSignal: AbortSignal.timeout(CONTROL_TIMEOUT_MS) });
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Where a store's files are served from.
 *
 * Only the local emulator (`scripts/blob-emulator.ts`) sets the API address,
 * and it serves files from the same origin. The SDK reads the same variable, so
 * reads and writes cannot point at different places.
 */
function filesOrigin(bucket: Bucket, storeId: string): string {
  const api = process.env.VERCEL_BLOB_API_URL || process.env.NEXT_PUBLIC_VERCEL_BLOB_API_URL;
  // Hostnames compare lowercase, and a store id in a token is mixed case.
  return api ? `${new URL(api).origin}/${bucket}` : `https://${storeId.toLowerCase()}.${bucket}.blob.vercel-storage.com`;
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export type UploadResult =
  | { ok: true; path: string; url: string | null; bytes: number }
  | StorageUnavailable
  | { ok: false; code: "upload_failed"; message: string; resolution?: string }
  /** Only without `upsert`: a file is already stored at this path. */
  | { ok: false; code: "already_exists"; message: string };

/**
 * Stores a file and returns its path.
 *
 * `url` is populated only for the public store, where a stable address is
 * correct. Private files deliberately return `url: null` — their address is
 * minted per download by {@link signedDownloadUrl}, and handing out a durable
 * one here is how a paid file ends up on a forum.
 */
export async function uploadFile(input: {
  bucket: Bucket;
  path: string;
  body: ArrayBuffer | Buffer;
  contentType: string;
  /** Overwrite a file already at this path. Off by default. */
  upsert?: boolean;
}): Promise<UploadResult> {
  const auth = credentials(input.bucket);
  if (!auth) return unavailable();
  const bytes = input.body.byteLength;
  try {
    await put(input.path, input.body, {
      ...auth,
      access: input.bucket,
      contentType: input.contentType,
      allowOverwrite: input.upsert ?? false,
      addRandomSuffix: false,
      multipart: bytes > MULTIPART_FROM_BYTES,
      abortSignal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
  } catch (err) {
    const message = messageOf(err);
    // A content-addressed path that is already there holds these exact bytes (D53 theme assets).
    if (!input.upsert && /already exists/i.test(message)) return { ok: false, code: "already_exists", message };
    return { ok: false, code: "upload_failed", message };
  }
  return {
    ok: true,
    path: input.path,
    url: input.bucket === PUBLIC_BUCKET ? publicMediaUrl(input.path) : null,
    bytes,
  };
}

/**
 * The last part of a private file's path, which is **the name the downloader's
 * browser saves it under** — Blob takes the name from the path and offers no
 * way to set another on the link. So a sold file is stored as
 * `{org}/files/{random id}/{this}`: the id keeps two `course.zip`s apart and the
 * path unguessable, and the shopper still receives `course.zip`.
 *
 * Plain letters, digits, dot, dash and underscore only. The path is signed, and
 * a character two sides encode differently would be a paid download that fails.
 */
export function downloadName(fileName: string): string {
  const clean = (s: string) =>
    s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  // Leading dots are a hidden file or a path, never the start of an extension.
  const name = fileName.replace(/^[./\\]+/, "");
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? clean(name.slice(dot + 1)).slice(0, 16) : "";
  const stem = clean(dot >= 0 ? name.slice(0, dot) : name).slice(0, 120) || "download";
  return ext ? `${stem}.${ext}` : stem;
}

/** Where a sold file is stored. See {@link downloadName}. */
export function soldFilePath(orgId: string, fileName: string, id: string = crypto.randomUUID()): string {
  return `${orgId}/files/${id}/${downloadName(fileName)}`;
}

export type SignedUrlResult =
  | { ok: true; url: string; expiresAt: Date }
  | StorageUnavailable
  | { ok: false; code: "sign_failed"; message: string };

/**
 * Mints a short-lived link to a private file. The link goes straight to the
 * store, so the bytes never touch a function (G5). It is saved under the last
 * part of the path — see {@link downloadName}.
 *
 * `fresh` skips the CDN, for a path that is overwritten in place: the cache may
 * serve the previous version for a minute after a write. Leave it off for sold
 * files, which never change and are cheaper to serve from the cache.
 */
export async function signedDownloadUrl(input: {
  path: string;
  ttlSeconds?: number;
  fresh?: boolean;
}): Promise<SignedUrlResult> {
  const auth = credentials(PRIVATE_BUCKET);
  if (!auth) return unavailable();
  const validUntil = Date.now() + (input.ttlSeconds ?? SIGNED_URL_TTL_SECONDS) * 1000;
  try {
    const token = await issueSignedToken({ ...auth, ...control(), pathname: input.path, operations: ["get"], validUntil });
    const { presignedUrl } = await presignUrl(token, { operation: "get", pathname: input.path, access: PRIVATE_BUCKET, validUntil });
    const url = new URL(`${filesOrigin(PRIVATE_BUCKET, auth.storeId)}/${encodePath(input.path)}`);
    url.search = new URL(presignedUrl).search;
    // Neither is part of what is signed: they say how to serve the file, not whether.
    url.searchParams.set("download", "1");
    if (input.fresh) url.searchParams.set("cache", "0");
    return { ok: true, url: url.href, expiresAt: new Date(validUntil) };
  } catch (err) {
    return { ok: false, code: "sign_failed", message: messageOf(err) };
  }
}

/**
 * The stable public address of a file in the public store, without a network
 * call. Null when the store is not connected.
 */
export function publicMediaUrl(path: string): string | null {
  const auth = credentials(PUBLIC_BUCKET);
  return auth && `${filesOrigin(PUBLIC_BUCKET, auth.storeId)}/${encodePath(path)}`;
}

/**
 * The path behind one of our public addresses, or null when the URL is anywhere
 * else — another host, the private store, a signed link. How a theme export
 * tells the store's own images (bundled) from images hosted elsewhere (left as
 * links).
 */
export function publicMediaPathOf(url: string): string | null {
  const prefix = publicMediaUrl("");
  if (!prefix) return null;
  const bare = url.split(/[?#]/)[0];
  if (!bare.startsWith(prefix)) return null;
  const rest = bare.slice(prefix.length);
  if (!rest) return null;
  try {
    const path = decodeURIComponent(rest);
    return path.split("/").some((seg) => seg === ".." || seg === "") ? null : path;
  } catch {
    return null;
  }
}

export type DownloadResult =
  | { ok: true; bytes: Uint8Array; contentType: string }
  | StorageUnavailable
  | { ok: false; code: "download_failed"; message: string };

/**
 * Reads a file into memory, for server-side processing only — bundling a
 * theme's images, reading an uploaded theme file. **Never a way to serve a file
 * to a person** (G5): that is {@link signedDownloadUrl}.
 */
export async function downloadFile(bucket: Bucket, path: string): Promise<DownloadResult> {
  let url = publicMediaUrl(path);
  if (bucket === PRIVATE_BUCKET) {
    const link = await signedDownloadUrl({ path, fresh: true });
    if (!link.ok) return link.code === "sign_failed" ? { ok: false, code: "download_failed", message: link.message } : link;
    url = link.url;
  }
  if (!url) return unavailable();
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
    if (!res.ok) return { ok: false, code: "download_failed", message: `storage answered ${res.status}` };
    return {
      ok: true,
      bytes: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  } catch (err) {
    return { ok: false, code: "download_failed", message: messageOf(err) };
  }
}

/** What `uploadPresigned` in `@vercel/blob/client` expects its route to answer with. */
export type UploadPermit = { delegationToken: string; signature: string; params: Record<string, string> };

export type UploadPermitResult =
  | { ok: true; url: string; permit: UploadPermit }
  | StorageUnavailable
  | { ok: false; code: "sign_failed"; message: string };

/**
 * Permission to upload **one file, to one path, up to one size**, straight from
 * the browser. The store enforces all three, and refuses to replace a file that
 * is already there. Nothing else about the caller is checked after this, so
 * every check belongs before it.
 *
 * `url` takes a plain `PUT` of the whole file. `permit` is the same permission
 * in the form the SDK uses to send a large file in parts.
 */
export async function permitUpload(input: {
  bucket: Bucket;
  path: string;
  maxBytes: number;
  ttlSeconds: number;
}): Promise<UploadPermitResult> {
  const auth = credentials(input.bucket);
  if (!auth) return unavailable();
  const limits = { pathname: input.path, maximumSizeInBytes: input.maxBytes, validUntil: Date.now() + input.ttlSeconds * 1000 };
  try {
    const token = await issueSignedToken({ ...auth, ...control(), ...limits, operations: ["put"] });
    const { presignedUrl } = await presignUrl(token, {
      ...limits,
      operation: "put",
      access: input.bucket,
      allowOverwrite: false,
      addRandomSuffix: false,
    });
    const params = Object.fromEntries(new URL(presignedUrl).searchParams);
    const { "vercel-blob-delegation": delegationToken, "vercel-blob-signature": signature, ...rest } = params;
    delete rest.pathname;
    return { ok: true, url: presignedUrl, permit: { delegationToken, signature, params: rest } };
  } catch (err) {
    return { ok: false, code: "sign_failed", message: messageOf(err) };
  }
}

export type FileInfoResult =
  | { ok: true; bytes: number; contentType: string; uploadedAt: Date }
  | StorageUnavailable
  | { ok: false; code: "not_found" | "lookup_failed"; message: string };

/** What the store really holds at a path — asked after a browser upload, never taken from the browser. */
export async function fileInfo(bucket: Bucket, path: string): Promise<FileInfoResult> {
  const auth = credentials(bucket);
  if (!auth) return unavailable();
  try {
    const found = await head(path, { ...auth, ...control() });
    return { ok: true, bytes: found.size, contentType: found.contentType, uploadedAt: found.uploadedAt };
  } catch (err) {
    return { ok: false, code: err instanceof BlobNotFoundError ? "not_found" : "lookup_failed", message: messageOf(err) };
  }
}

/** Removes a file. Missing is not an error — deletion is meant to be idempotent. */
export async function deleteFile(bucket: Bucket, path: string): Promise<void> {
  const auth = credentials(bucket);
  if (!auth) return;
  await del(path, { ...auth, ...control() });
}

/** Removes several files at once, 1,000 at most. Missing ones are not an error. */
export async function deleteFiles(bucket: Bucket, paths: string[]): Promise<void> {
  const auth = credentials(bucket);
  if (auth && paths.length > 0) await del(paths, { ...auth, abortSignal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
}

export type StoredFile = { path: string; bytes: number; uploadedAt: Date };

/** One page of what is stored, of everything or of one folder. No `cursor` in the answer means that was the last. */
export async function listFiles(bucket: Bucket, input: { folder?: string; cursor?: string }): Promise<{ files: StoredFile[]; cursor?: string }> {
  const auth = credentials(bucket);
  if (!auth) return { files: [] };
  const page = await list({ ...auth, ...control(), prefix: input.folder, limit: 1000, cursor: input.cursor });
  return {
    files: page.blobs.map((b) => ({ path: b.pathname, bytes: b.size, uploadedAt: b.uploadedAt })),
    cursor: page.hasMore ? page.cursor : undefined,
  };
}

/**
 * Removes every file under a folder, except those under `keep`. Safe to repeat,
 * and what a second run finds left is what the first could not finish.
 *
 * `folder` must end in a slash: `org_1` alone would also match `org_10/…`.
 */
export async function deleteFolder(bucket: Bucket, folder: string, keep?: string): Promise<{ ok: true; deleted: number } | { ok: false; message: string }> {
  if (!/[^/]\/$/.test(folder)) throw new Error(`"${folder}" is not a folder`);
  const auth = credentials(bucket);
  // No store connected, so nothing was ever put in one.
  if (!auth) return { ok: true, deleted: 0 };
  let deleted = 0;
  try {
    let cursor: string | undefined;
    do {
      const page = await listFiles(bucket, { folder, cursor });
      const paths = page.files.map((f) => f.path).filter((path) => path.startsWith(folder) && !(keep && path.startsWith(keep)));
      await deleteFiles(bucket, paths);
      deleted += paths.length;
      cursor = page.cursor;
    } while (cursor);
    return { ok: true, deleted };
  } catch (err) {
    return { ok: false, message: messageOf(err) };
  }
}
