import { and, asc, count, eq, isNull, or, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { badRequest, intParam, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { assertFileStore, assertStorageRoom } from "@/lib/commerce/file-uploads";
import { mediaQuotaFrom, mediaUsageFor } from "@/lib/commerce/media-usage";
import { hasFile } from "@/lib/commerce/removed-files";
import { db, digitalAssets } from "@/lib/db";
import { entitlementsFor } from "@/lib/plans";
import { siteScope } from "@/lib/tenancy";
import { PRIVATE_BUCKET, isStorageConfigured, soldFilePath, uploadFile } from "@/lib/storage";
import { storageNotConfigured } from "@/lib/storage/refusal";
import { MAX_THROUGH_ROUTE_BYTES, limitLabel } from "@/lib/upload-limits";

/**
 * `/api/digital-assets` (§18.8) — the files a merchant sells.
 *
 * **`POST` is a route, not a registry action, and that is deliberate.** Actions
 * take JSON and write their input to an audit table; pushing a course file
 * through that as base64 would be absurd. So a small file lands here, a large
 * one goes straight to storage through `./uploads` (D62), and everything
 * a merchant then *does* with the asset — attach, detach, delete, set a download
 * policy — goes through `delivery.*` actions (§22 rule 1). The upload creates a
 * file; it does not change what any product sells.
 *
 * Files go to the **private** store and no URL is ever returned. Access is a
 * signed link minted per download from a paid grant — see `lib/storage` and
 * `/_sites/:site/download/:token`.
 */

export const GET = orgHandler(
  async (req, { orgId, session }) => {
    const sp = new URL(req.url).searchParams;
    const { page, limit, offset } = pagination(sp);

    const conds: SQL[] = [
      eq(digitalAssets.orgId, orgId),
      hasFile,
      // Shared files and the caller's own stores' files (D52) — `siteScope`
      // narrows to the caller's stores.
      or(isNull(digitalAssets.siteId), siteScope(orgId, digitalAssets.siteId))!,
    ];
    const siteId = intParam(sp, "siteId");
    if (siteId != null) conds.push(eq(digitalAssets.siteId, siteId));
    const where = and(...conds);

    const [totalRow] = await db.select({ c: count() }).from(digitalAssets).where(where);
    const rows = await db
      .select()
      .from(digitalAssets)
      .where(where)
      .orderBy(asc(digitalAssets.id))
      .limit(limit)
      .offset(offset);

    return NextResponse.json({
      items: rows.map((a) => ({
        ...a,
        // No URL, by design. A durable address for a paid file is one leak away
        // from being the product.
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
      total: Number(totalRow?.c ?? 0),
      page,
      limit,
      /** Usage against the plan's G5 allowance — storage enforced at upload, delivery reported. */
      usage: await mediaUsageFor(db, orgId, {
        quota: mediaQuotaFrom(entitlementsFor(session.org).media),
      }),
    });
  },
  { permission: "catalog.read" },
);

export const POST = orgHandler(
  async (req, { orgId, session }) => {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw badRequest('multipart field "file" is required');
    if (file.size === 0) throw badRequest("file is empty");
    if (file.size > MAX_THROUGH_ROUTE_BYTES) {
      throw badRequest(
        `file is over ${limitLabel(MAX_THROUGH_ROUTE_BYTES)}, which is the most this endpoint takes. Upload it straight to storage: ` +
          "start with POST /api/digital-assets/uploads.",
        { reason: "use_direct_upload", useEndpoint: "/api/digital-assets/uploads" },
      );
    }

    const siteIdRaw = form.get("siteId");
    const siteId = typeof siteIdRaw === "string" && siteIdRaw !== "" ? Number(siteIdRaw) : null;
    if (siteId != null && !Number.isInteger(siteId)) throw badRequest("siteId must be a number");
    await assertFileStore(session, siteId);

    if (!isStorageConfigured(PRIVATE_BUCKET)) return storageNotConfigured("this file");
    await assertStorageRoom(session, file.size);

    const label = typeof form.get("label") === "string" ? (form.get("label") as string) : null;

    // Under a random id: two merchants both uploading `course.zip` must not collide.
    const storagePath = soldFilePath(orgId, file.name || "download");

    const uploaded = await uploadFile({
      bucket: PRIVATE_BUCKET,
      path: storagePath,
      body: await file.arrayBuffer(),
      contentType: file.type || "application/octet-stream",
    });

    if (!uploaded.ok) {
      return NextResponse.json(
        { error: { code: "UPLOAD_FAILED", message: uploaded.message, details: uploaded } },
        { status: uploaded.code === "configuration_required" ? 503 : 502 },
      );
    }

    const [row] = await db
      .insert(digitalAssets)
      .values({
        orgId,
        siteId,
        storagePath,
        fileName: file.name || "download",
        contentType: file.type || "application/octet-stream",
        sizeBytes: uploaded.bytes,
        label,
      })
      .returning();

    return NextResponse.json(
      {
        ...row,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        usage: await mediaUsageFor(db, orgId, { quota: mediaQuotaFrom(entitlementsFor(session.org).media) }),
      },
      { status: 201 },
    );
  },
  { permission: "catalog.write" },
);
