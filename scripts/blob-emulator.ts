/**
 * A stand-in for Vercel Blob on this machine, for tests and for working on
 * uploads without a Vercel account (D62).
 *
 * Run: `pnpm blob:local`, with these in the app's environment —
 *
 *   NEXT_PUBLIC_VERCEL_BLOB_API_URL=http://127.0.0.1:5560/api
 *   PUBLIC_BLOB_READ_WRITE_TOKEN=vercel_blob_rw_localpublic_x
 *   PRIVATE_BLOB_READ_WRITE_TOKEN=vercel_blob_rw_localprivate_x
 *
 * **The app runs no test-only code against it**: that first variable is the
 * SDK's own, so every request the real store would get, this gets. It refuses
 * what the real one refuses and the app depends on — a bad or expired
 * signature, a wrong path, a file over its permitted size, a path already
 * taken, a private file without a link. **A file sent in parts is not held to
 * its size**, because the real one does not hold it either. It proves Markii's half of the
 * exchange; `pnpm storage:check` is what tries the real stores.
 *
 * Files live in memory and are gone when it stops. It listens on this machine
 * only, and its tokens open nothing anywhere else.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";

const PORT = Number(process.env.BLOB_EMULATOR_PORT ?? 5560);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SECRET = randomUUID();

type Access = "public" | "private";
type Stored = { body: Buffer; contentType: string; uploadedAt: string };
const files = new Map<string, Stored>();
const partial = new Map<string, Map<number, Buffer>>();

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const hmac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");

const SIGNED_PARAMS = [
  "add-random-suffix", "allow-overwrite", "allowed-content-types", "cache-control-max-age", "callback-token-payload",
  "callback-url", "if-match", "maximum-size-in-bytes", "valid-until",
].map((k) => `vercel-blob-${k}`);

type Grant = { storeId: string; pathname: string; operations: string[]; validUntil: number; maximumSizeInBytes?: number };

/** Checks a signed request the way the store does, and returns what it allows. */
function verify(query: URLSearchParams, operation: string, pathname: string): Grant {
  const refuse = () => new Refusal(403, "forbidden", "Access denied");
  const delegation = query.get("vercel-blob-delegation") ?? "";
  const [payload, mac] = delegation.split(".");
  if (!payload || mac !== hmac(SECRET, payload)) throw refuse();
  const lines = [`operation=${operation}`, `pathname=${pathname}`];
  for (const key of SIGNED_PARAMS) if (query.get(key)) lines.push(`${key}=${query.get(key)}`);
  if (query.get("vercel-blob-signature") !== hmac(hmac(SECRET, delegation), lines.sort().join("\n"))) throw refuse();
  const grant = JSON.parse(Buffer.from(payload, "base64url").toString()) as Grant;
  const until = Math.min(grant.validUntil, Number(query.get("vercel-blob-valid-until") ?? Infinity));
  if (Date.now() > until || !grant.operations.includes(operation) || grant.pathname !== pathname) throw refuse();
  return grant;
}

const accessOf = (storeId: string): Access => (storeId.toLowerCase().endsWith("private") ? "private" : "public");

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function describe(access: Access, pathname: string, file: Stored) {
  const url = `${ORIGIN}/${access}/${pathname}`;
  return {
    url,
    downloadUrl: `${url}?download=1`,
    pathname,
    contentType: file.contentType,
    contentDisposition: `inline; filename="${pathname.split("/").pop()}"`,
    size: file.body.length,
    uploadedAt: file.uploadedAt,
    cacheControl: "public, max-age=2592000",
    etag: `"${createHash("md5").update(file.body).digest("hex")}"`,
  };
}

async function api(req: IncomingMessage, url: URL): Promise<unknown> {
  const query = url.searchParams;
  const route = url.pathname.replace(/^\/api\/?/, "");
  const pathname = query.get("pathname") ?? "";
  const token = /^Bearer vercel_blob_rw_([^_]+)_/.exec(req.headers.authorization ?? "")?.[1];

  let storeId = token;
  let grant: Grant | null = null;
  if (!storeId) {
    grant = verify(query, "put", pathname);
    storeId = grant.storeId;
  }
  const access = accessOf(storeId);
  const wanted = req.headers["x-vercel-blob-access"];
  if (wanted && wanted !== access) throw new Refusal(400, "bad_request", `Cannot use ${wanted} access on a ${access} store`);
  const key = `${access}/${pathname}`;

  const save = (body: Buffer, limit?: number) => {
    if (limit !== undefined && body.length > limit) throw new Refusal(400, "bad_request", `the file length cannot be greater than ${limit}`);
    const overwrite = grant ? query.get("vercel-blob-allow-overwrite") === "true" : req.headers["x-allow-overwrite"] === "1";
    if (files.has(key) && !overwrite) throw new Refusal(400, "bad_request", "This blob already exists, use `allowOverwrite: true` if you want to overwrite it.");
    const file = { body, contentType: String(req.headers["x-content-type"] ?? req.headers["content-type"] ?? "application/octet-stream"), uploadedAt: new Date().toISOString() };
    files.set(key, file);
    return describe(access, pathname, file);
  };

  if (route === "" && req.method === "PUT") return save(await readBody(req), grant?.maximumSizeInBytes);
  if (route === "mpu" && req.method === "POST") {
    const action = req.headers["x-mpu-action"];
    if (action === "create") {
      const uploadId = randomUUID();
      partial.set(uploadId, new Map());
      return { key: pathname, uploadId };
    }
    const parts = partial.get(String(req.headers["x-mpu-upload-id"]));
    if (!parts) throw new Refusal(404, "not_found", "No such upload");
    if (action === "upload") {
      const number = Number(req.headers["x-mpu-part-number"]);
      parts.set(number, await readBody(req));
      return { etag: `"part-${number}"` };
    }
    await readBody(req);
    partial.delete(String(req.headers["x-mpu-upload-id"]));
    return save(Buffer.concat([...parts].sort(([a], [b]) => a - b).map(([, part]) => part)));
  }

  if (grant) throw new Refusal(403, "forbidden", "Access denied");
  if (route === "" && req.method === "GET" && !query.has("url")) {
    // A list: every file under a prefix, a page at a time. The cursor is the last path given.
    const limit = Number(query.get("limit") ?? 1000);
    const after = query.get("cursor") ?? "";
    const paths = [...files.keys()]
      .filter((k) => k.startsWith(`${access}/${query.get("prefix") ?? ""}`))
      .map((k) => k.slice(access.length + 1))
      .filter((path) => path > after)
      .sort();
    const page = paths.slice(0, limit);
    return {
      blobs: page.map((path) => describe(access, path, files.get(`${access}/${path}`)!)),
      hasMore: paths.length > limit,
      ...(paths.length > limit ? { cursor: page.at(-1) } : {}),
    };
  }
  if (route === "" && req.method === "GET") {
    const wantedPath = query.get("url") ?? "";
    const file = files.get(`${access}/${wantedPath}`);
    if (!file) throw new Refusal(404, "not_found", "The requested blob does not exist");
    return describe(access, wantedPath, file);
  }
  const body = JSON.parse((await readBody(req)).toString() || "{}");
  if (route === "delete") {
    for (const path of body.urls as string[]) files.delete(`${access}/${path}`);
    return null;
  }
  if (route === "signed-token") {
    const payload = Buffer.from(JSON.stringify({ operations: ["get"], validUntil: Date.now() + 3_600_000, ...body, storeId })).toString("base64url");
    const delegationToken = `${payload}.${hmac(SECRET, payload)}`;
    return { delegationToken, clientSigningToken: hmac(SECRET, delegationToken), validUntil: body.validUntil };
  }
  throw new Refusal(404, "not_found", "Unknown request");
}

function serveFile(url: URL): { file: Stored; headers: Record<string, string> } {
  const [, access, ...rest] = url.pathname.split("/");
  const pathname = decodeURIComponent(rest.join("/"));
  if (access === "private") verify(url.searchParams, "get", pathname);
  const file = files.get(`${access}/${pathname}`);
  if (!file) throw new Refusal(404, "not_found", "The requested blob does not exist");
  const how = url.searchParams.get("download") === "1" ? "attachment" : "inline";
  return { file, headers: { "content-type": file.contentType, "content-disposition": `${how}; filename="${pathname.split("/").pop()}"` } };
}

createServer(async (req, res) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "PUT,OPTIONS,POST,DELETE,GET" };
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(200, { ...cors, "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "" }).end();
      return;
    }
    const url = new URL(req.url ?? "/", ORIGIN);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const answer = await api(req, url);
      res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify(answer));
      return;
    }
    const { file, headers } = serveFile(url);
    res.writeHead(200, { ...cors, ...headers, "content-length": file.body.length }).end(req.method === "HEAD" ? undefined : file.body);
  } catch (err) {
    const { status, code, message } = err instanceof Refusal ? err : new Refusal(500, "unknown_error", String(err));
    res.writeHead(status, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ error: { code, message } }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Local file storage on ${ORIGIN} — files are lost when this stops.`));
