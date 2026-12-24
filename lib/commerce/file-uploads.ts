import "server-only";

import { and, eq, isNull, like, lt, or, sql } from "drizzle-orm";
import { ApiError, badRequest, notFound } from "../api";
import { assertOrgWideReach } from "../auth/reach";
import type { AuthContext } from "../auth/session";
import { db, digitalAssets, fileUploads, sites, type DigitalAsset } from "../db";
import { entitlementsFor } from "../plans";
import { PRIVATE_BUCKET, deleteFile, fileInfo, permitUpload, soldFilePath, type UploadPermit } from "../storage";
import { ownSites, siteScope } from "../tenancy";
import { MAX_FILE_BYTES, limitLabel } from "../upload-limits";
import { mediaQuotaFrom, mediaUsageFor, storageAllows } from "./media-usage";

/**
 * Uploading a file a merchant sells, straight from their browser (§18.8, D62).
 *
 * 1. {@link startUpload} makes every check — the store, the size, the plan's
 *    allowance — and records what is coming.
 * 2. {@link permitFor} issues permission for that one path and size, and the
 *    browser sends the file to storage in parts.
 * 3. {@link finishUpload} asks storage what arrived and creates the asset.
 *
 * A function accepts a 4.5 MB body, so nothing larger can come through a
 * route. The cost is that a file can arrive and never be claimed: the record
 * from step 1 is what lets {@link sweepUploads} find and delete it.
 */

/** Long enough for the largest file on a slow line — 5 GB at 1 Mbps is about 12 hours. */
const PERMIT_TTL_SECONDS = 12 * 60 * 60;
/** An upload that began inside the permit may still be arriving when it ends. */
const SWEEP_GRACE_MS = 60 * 60 * 1000;

type Caller = Pick<AuthContext, "org" | "storeIds">;

/** Refuses a store the caller cannot reach, and a shared file from someone scoped to some stores (D52). */
export async function assertFileStore(caller: Caller, siteId: number | null): Promise<void> {
  if (siteId == null) return assertOrgWideReach(caller.storeIds, "A file shared by every store");
  const [site] = await db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, siteId), ownSites(caller.org.id)))
    .limit(1);
  if (!site) throw badRequest("That store does not belong to this organization");
}

/**
 * Refuses a file the plan has no room for, **before** any byte is stored.
 * Uploads still on their way count as stored, so several started together
 * cannot each pass a check that all of them together would fail.
 */
export async function assertStorageRoom(caller: Caller, fileBytes: number): Promise<void> {
  const quota = mediaQuotaFrom(entitlementsFor(caller.org).media);
  const usage = await mediaUsageFor(db, caller.org.id, { quota });
  const [arriving] = await db
    .select({ bytes: sql<string>`coalesce(sum(${fileUploads.sizeBytes}), 0)` })
    .from(fileUploads)
    .where(and(eq(fileUploads.orgId, caller.org.id), eq(fileUploads.abandoned, false)));
  const arrivingBytes = Number(arriving?.bytes ?? 0);
  const room = storageAllows(usage.storageBytes + arrivingBytes, fileBytes, quota);
  if (room.allowed) return;
  throw new ApiError(
    "QUOTA_EXCEEDED",
    409,
    `This file would take your stored files past your plan's ${limitLabel(quota.storageBytes)} storage allowance.`,
    {
      quota: "storage",
      storageBytes: usage.storageBytes,
      arrivingBytes,
      quotaBytes: room.quotaBytes,
      fileBytes: room.fileBytes,
      overByBytes: room.overByBytes,
      resolution:
        (arrivingBytes > 0 ? "Uploads still in progress count too: wait for them to finish or cancel them. " : "") +
        "Delete files you no longer sell, or move to a plan with more storage. Files already " +
        "stored keep serving to your customers either way.",
    },
  );
}

function storageError(code: string, message: string): ApiError {
  return code === "configuration_required"
    ? new ApiError("CONFIGURATION_REQUIRED", 503, "File storage is not configured, so this file cannot be stored.", {
        resolution: "File storage is not configured on this deployment. Contact your Markii admin.",
      })
    : new ApiError("UPSTREAM_ERROR", 502, "File storage did not answer. Try again.", { reason: code, message });
}

export async function startUpload(
  caller: Caller,
  input: { fileName: string; contentType: string; sizeBytes: number; siteId: number | null; label: string | null },
): Promise<{ uploadId: string; pathname: string; expiresAt: Date }> {
  if (input.sizeBytes > MAX_FILE_BYTES) {
    throw badRequest(
      `file exceeds the ${limitLabel(MAX_FILE_BYTES)} limit. Markii does not host ` +
        "video — use a Mux, Vimeo, or YouTube embed instead.",
    );
  }
  await assertFileStore(caller, input.siteId);

  // The same file again means the last try was given up on: a closed tab would
  // otherwise hold its allowance until the sweep and refuse the retry.
  await db
    .update(fileUploads)
    .set({ abandoned: true })
    .where(
      and(
        eq(fileUploads.orgId, caller.org.id),
        input.siteId == null ? isNull(fileUploads.siteId) : eq(fileUploads.siteId, input.siteId),
        eq(fileUploads.fileName, input.fileName),
        eq(fileUploads.sizeBytes, input.sizeBytes),
      ),
    );
  await assertStorageRoom(caller, input.sizeBytes);

  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + PERMIT_TTL_SECONDS * 1000 + SWEEP_GRACE_MS);
  const storagePath = soldFilePath(caller.org.id, input.fileName, id);
  await db.insert(fileUploads).values({ id, orgId: caller.org.id, storagePath, expiresAt, ...input });
  return { uploadId: id, pathname: storagePath, expiresAt };
}

/** An upload this caller may act on; anything else answers as one that never existed. */
async function ownUpload(caller: Caller, id: string) {
  const [row] = await db
    .select()
    .from(fileUploads)
    .where(
      and(
        eq(fileUploads.id, id),
        eq(fileUploads.orgId, caller.org.id),
        eq(fileUploads.abandoned, false),
        or(isNull(fileUploads.siteId), siteScope(caller.org.id, fileUploads.siteId)),
      ),
    )
    .limit(1);
  if (row && row.siteId == null) assertOrgWideReach(caller.storeIds, "A file shared by every store");
  return row ?? null;
}

/** Permission to send the file, for the rest of the upload's life and never longer. */
export async function permitFor(caller: Caller, id: string): Promise<UploadPermit> {
  const upload = await ownUpload(caller, id);
  const ttlSeconds = upload ? Math.floor((upload.expiresAt.getTime() - SWEEP_GRACE_MS - Date.now()) / 1000) : 0;
  if (!upload || ttlSeconds <= 0) throw notFound("Upload");
  const got = await permitUpload({ bucket: PRIVATE_BUCKET, path: upload.storagePath, maxBytes: upload.sizeBytes, ttlSeconds });
  if (!got.ok) throw storageError(got.code, got.message);
  return got.permit;
}

/**
 * Turns an upload that has arrived into a file the store can sell.
 *
 * The size recorded is storage's answer, never the browser's: it is what the
 * allowance is measured in. Safe to call twice — a caller that lost the first
 * answer gets the same file back.
 */
export async function finishUpload(caller: Caller, id: string): Promise<DigitalAsset> {
  const upload = await ownUpload(caller, id);
  if (!upload) {
    const [done] = await db
      .select()
      .from(digitalAssets)
      .where(
        and(
          eq(digitalAssets.orgId, caller.org.id),
          like(digitalAssets.storagePath, `${caller.org.id}/files/${id}/%`),
          or(isNull(digitalAssets.siteId), siteScope(caller.org.id, digitalAssets.siteId)),
        ),
      )
      .limit(1);
    if (!done) throw notFound("Upload");
    return done;
  }

  const stored = await fileInfo(PRIVATE_BUCKET, upload.storagePath);
  if (!stored.ok) {
    if (stored.code === "not_found") throw new ApiError("CONFLICT", 409, "This file has not finished uploading.", { reason: "not_uploaded" });
    throw storageError(stored.code, stored.message);
  }
  // This check is the size limit. Vercel enforces the permitted size on a file
  // sent in one piece and not on one sent in parts (tried 2026-12-24), so the
  // allowance would otherwise be whatever a browser claimed. The row stays, for
  // the sweep: its permission could still send the file again.
  if (stored.bytes > upload.sizeBytes || stored.bytes === 0) {
    await db.update(fileUploads).set({ abandoned: true }).where(eq(fileUploads.id, id));
    await deleteFile(PRIVATE_BUCKET, upload.storagePath).catch((e) => console.error(`[uploads] could not delete refused upload ${id}`, e));
    throw new ApiError("CONFLICT", 409, "What arrived is not the file that was sent. Upload it again.", { reason: "size_mismatch" });
  }

  const asset = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .delete(fileUploads)
      .where(and(eq(fileUploads.id, id), eq(fileUploads.abandoned, false)))
      .returning();
    if (!claimed) return null;
    const [row] = await tx
      .insert(digitalAssets)
      .values({
        orgId: claimed.orgId,
        siteId: claimed.siteId,
        storagePath: claimed.storagePath,
        fileName: claimed.fileName,
        contentType: claimed.contentType,
        sizeBytes: stored.bytes,
        label: claimed.label,
      })
      .returning();
    return row;
  });
  // Someone else finished or cancelled it between the read and the claim.
  return asset ?? finishUpload(caller, id);
}

/** Gives the allowance back now; the sweep removes whatever arrived. */
export async function cancelUpload(caller: Caller, id: string): Promise<void> {
  const upload = await ownUpload(caller, id);
  if (upload) await db.update(fileUploads).set({ abandoned: true }).where(eq(fileUploads.id, upload.id));
}

/**
 * Deletes files that arrived and were never claimed, once no permission to send
 * them can still be valid. The row goes only after its file, so a failure is
 * tried again the next night.
 */
export async function sweepUploads(now = new Date(), limit = 500): Promise<number> {
  const due = await db
    .select({ id: fileUploads.id, path: fileUploads.storagePath })
    .from(fileUploads)
    .where(lt(fileUploads.expiresAt, now))
    .limit(limit);
  let swept = 0;
  for (const { id, path } of due) {
    try {
      await deleteFile(PRIVATE_BUCKET, path);
      await db.delete(fileUploads).where(eq(fileUploads.id, id));
      swept++;
    } catch (e) {
      console.error(`[uploads] could not delete unclaimed upload ${id}`, e);
    }
  }
  return swept;
}
