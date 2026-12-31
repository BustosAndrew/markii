import "server-only";

import { ApiError, badRequest } from "../../api";
import { PRIVATE_BUCKET, deleteFile, downloadFile, fileInfo, permitUpload, uploadFile } from "../../storage";
import { DOCUMENT_KEEP_DAYS } from "../../storage/cleanup";
import { CHAT_DOCUMENT_TYPES, MAX_CHAT_DOCUMENT_BYTES, limitLabel } from "../../upload-limits";
import { UnreadableDocument, documentKind, readDocument, type ReadDocument } from "./extract";

/**
 * Documents a person gives an agent (D176): private, theirs alone, and deleted
 * after {@link DOCUMENT_KEEP_DAYS} days by the nightly cleanup.
 *
 * A price list or a supplier's contract is not for the public store, where
 * photos go. The path holds the person's id, so another member of the same
 * organization who learned an id would still find nothing. What is kept is the
 * text; the file itself only when there is something in it to look at: a PDF's
 * pages, or pictures (D177).
 */

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.[a-z]{2,4}";
export const DOCUMENT_ID = new RegExp(`^${ID}$`);
/** How a message names a document. Not an address: nothing can fetch it. */
export const DOCUMENT_URL = new RegExp(`^markii-document:${ID}$`);
export const documentUrl = (id: string) => `markii-document:${id}`;
export const documentIdOf = (url: string) => url.slice("markii-document:".length);

const PERMIT_SECONDS = 15 * 60;

export type Owner = { orgId: string; userId: string };
export type StoredDocument = ReadDocument & { name: string };

const folder = (o: Owner) => `${o.orgId}/agent-documents/${o.userId}`;
const filePath = (o: Owner, id: string) => `${folder(o)}/${id}`;
const textPath = (o: Owner, id: string) => `${folder(o)}/${id}.json`;

function storageRefusal(code: string): ApiError {
  return code === "configuration_required"
    ? new ApiError("CONFIGURATION_REQUIRED", 503, "File storage is not configured, so documents cannot be added.", {
        resolution: "File storage is not configured on this deployment. Contact your Markii admin.",
      })
    : new ApiError("UPSTREAM_ERROR", 502, "File storage did not answer. Try again.", { reason: code });
}

/** Step 1: a link the browser sends the file to. It is too big to come through a route (D62). */
export async function startDocument(owner: Owner, input: { name: string; sizeBytes: number }) {
  const kind = documentKind(input.name);
  if ("refusal" in kind) throw badRequest(kind.refusal, { reason: "document_kind" });
  if (input.sizeBytes > MAX_CHAT_DOCUMENT_BYTES) throw badRequest(`A document can be up to ${limitLabel(MAX_CHAT_DOCUMENT_BYTES)}.`);
  const id = `${crypto.randomUUID()}.${kind.extension}`;
  const permit = await permitUpload({ bucket: PRIVATE_BUCKET, path: filePath(owner, id), maxBytes: input.sizeBytes, ttlSeconds: PERMIT_SECONDS });
  if (!permit.ok) throw storageRefusal(permit.code);
  return { id, uploadUrl: permit.url, method: "PUT" as const, headers: { "content-type": CHAT_DOCUMENT_TYPES[kind.extension].mediaType } };
}

/** Step 2: reads what arrived and keeps its text. Safe to call again: a second reading says the same. */
export async function finishDocument(owner: Owner, id: string, name: string): Promise<StoredDocument> {
  const again = await loadDocument(owner, id);
  if (again) return again;
  const path = filePath(owner, id);
  const info = await fileInfo(PRIVATE_BUCKET, path);
  if (!info.ok) {
    if (info.code === "not_found") throw new ApiError("CONFLICT", 409, "This document has not finished uploading.", { reason: "not_uploaded" });
    throw storageRefusal(info.code);
  }
  const drop = () => deleteFile(PRIVATE_BUCKET, path).catch((e) => console.error("[agents] could not delete a document", { id, error: e }));
  // Storage enforces the size it was told, and this is what decides whether it is opened.
  if (info.bytes > MAX_CHAT_DOCUMENT_BYTES || info.bytes === 0) {
    await drop();
    throw badRequest(info.bytes === 0 ? "This file is empty." : `A document can be up to ${limitLabel(MAX_CHAT_DOCUMENT_BYTES)}.`);
  }
  const file = await downloadFile(PRIVATE_BUCKET, path);
  if (!file.ok) throw storageRefusal(file.code);

  let document: StoredDocument;
  try {
    document = { name, ...(await readDocument(id.slice(id.lastIndexOf(".") + 1), file.bytes)) };
  } catch (e) {
    await drop();
    if (e instanceof UnreadableDocument) throw badRequest(e.message, { reason: "document_unreadable" });
    throw e;
  }
  const saved = await uploadFile({
    bucket: PRIVATE_BUCKET,
    path: textPath(owner, id),
    body: Buffer.from(JSON.stringify(document)),
    contentType: "application/json",
  });
  if (!saved.ok && saved.code !== "already_exists") throw storageRefusal(saved.code);
  if (!document.pdfPages && !document.pictures.length) await drop();
  return document;
}

/** Null only when storage says there is no such file: not answering is not the same as gone. */
async function fetchOwn(path: string): Promise<Uint8Array | null> {
  const got = await downloadFile(PRIVATE_BUCKET, path);
  if (got.ok) return got.bytes;
  const info = await fileInfo(PRIVATE_BUCKET, path);
  if (!info.ok && info.code === "not_found") return null;
  throw storageRefusal(got.code);
}

/** A document's text, or null when it is not this person's or no longer kept. */
export async function loadDocument(owner: Owner, id: string): Promise<StoredDocument | null> {
  if (!DOCUMENT_ID.test(id)) return null;
  const bytes = await fetchOwn(textPath(owner, id));
  return bytes && (JSON.parse(Buffer.from(bytes).toString("utf8")) as StoredDocument);
}

/** The file itself, for looking at a PDF's pages or the pictures in it. Null for one that has neither. */
export async function loadFile(owner: Owner, id: string): Promise<Uint8Array | null> {
  if (!DOCUMENT_ID.test(id)) return null;
  return fetchOwn(filePath(owner, id));
}

export { DOCUMENT_KEEP_DAYS };
