import { NextResponse } from "next/server";
import { badRequest } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { MAX_PHOTO_BYTES, PHOTO_EXTENSIONS, limitLabel } from "@/lib/upload-limits";
import { PUBLIC_BUCKET, isStorageConfigured, uploadFile } from "@/lib/storage";
import { storageNotConfigured } from "@/lib/storage/refusal";

/**
 * `POST /api/uploads` (§4) — product photos, to Vercel Blob (D62).
 *
 * A deployment with no file store answers an explicit *configuration required*
 * rather than writing to its own disk, which is wiped whenever an instance
 * recycles: the upload would appear to succeed and the photo 404 an hour later.
 *
 * Photos go in the **public** store on purpose. They are referenced from
 * storefront HTML and JSON-LD, so a signed link would expire out of a cached
 * page and break agent legibility. Files a merchant *sells* live in a private
 * store and are never public — see `lib/storage`.
 *
 * On Vercel nothing over 4.5 MB reaches this route; `./direct` takes those.
 * The dashboard treats `url` as opaque (`CLAUDE.md`).
 */
export const POST = orgHandler(
  async (req, { orgId }) => {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw badRequest('multipart field "file" is required');
    if (file.size > MAX_PHOTO_BYTES) throw badRequest(`file exceeds the ${limitLabel(MAX_PHOTO_BYTES)} limit`);

    const ext = PHOTO_EXTENSIONS[file.type];
    if (!ext) throw badRequest("only png, jpg or webp images are allowed");
    if (!isStorageConfigured(PUBLIC_BUCKET)) return storageNotConfigured("this upload");

    // Keyed by org so one tenant's uploads are never in another's prefix.
    const result = await uploadFile({
      bucket: PUBLIC_BUCKET,
      path: `${orgId}/${crypto.randomUUID()}.${ext}`,
      body: await file.arrayBuffer(),
      contentType: file.type,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: { code: "UPLOAD_FAILED", message: result.message, details: result } },
        { status: result.code === "configuration_required" ? 503 : 502 },
      );
    }
    return NextResponse.json({ url: result.url, path: result.path }, { status: 201 });
  },
  // Products, and the pages, posts and design chat a developer writes.
  { permission: ["catalog.write", "cms.write"] },
);
