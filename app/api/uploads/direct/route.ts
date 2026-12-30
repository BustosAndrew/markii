import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { MAX_PHOTO_BYTES, PHOTO_EXTENSIONS, limitLabel } from "@/lib/upload-limits";
import { PUBLIC_BUCKET, isStorageConfigured, permitUpload, publicMediaUrl } from "@/lib/storage";
import { storageNotConfigured } from "@/lib/storage/refusal";

/**
 * `POST /api/uploads/direct` (§4, D62) — a link the browser `PUT`s one photo to,
 * for photos too big to come through `POST /api/uploads`. `url` is where the
 * photo will be once the `PUT` succeeds, and names nothing until then.
 *
 * Storage serves a file as the type its name ends in, and the name is chosen
 * here, so whatever is sent can only ever be served as a photo.
 */
const body = z
  .object({
    contentType: z.string().refine((t) => t in PHOTO_EXTENSIONS, "only png, jpg or webp images are allowed"),
    sizeBytes: z.number().int().positive().max(MAX_PHOTO_BYTES, `file exceeds the ${limitLabel(MAX_PHOTO_BYTES)} limit`),
  })
  .strict();

export const POST = orgHandler(
  async (req, { orgId }) => {
    const { contentType, sizeBytes } = body.parse(await req.json());
    if (!isStorageConfigured(PUBLIC_BUCKET)) return storageNotConfigured("this upload");
    const path = `${orgId}/${crypto.randomUUID()}.${PHOTO_EXTENSIONS[contentType]}`;
    const permit = await permitUpload({ bucket: PUBLIC_BUCKET, path, maxBytes: sizeBytes, ttlSeconds: 10 * 60 });
    if (!permit.ok) throw new ApiError("UPSTREAM_ERROR", 502, "File storage did not answer. Try again.", { reason: permit.code });
    return NextResponse.json(
      { uploadUrl: permit.url, method: "PUT", headers: { "content-type": contentType }, url: publicMediaUrl(path) },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  },
  // Products, and the pages, posts and design chat a developer writes.
  { permission: ["catalog.write", "cms.write"] },
);
