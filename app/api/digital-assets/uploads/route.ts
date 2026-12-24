import { NextResponse } from "next/server";
import { z } from "zod";
import { orgHandler } from "@/lib/auth/handler";
import { startUpload } from "@/lib/commerce/file-uploads";
import { PRIVATE_BUCKET, isStorageConfigured } from "@/lib/storage";
import { storageNotConfigured } from "@/lib/storage/refusal";

/**
 * `POST /api/digital-assets/uploads` (§18.8, D62) — step 1 of uploading a file
 * to sell: every check, before a byte is sent. Answers with an `uploadId` and
 * the `pathname` to send the file to; `…/{id}/permit` authorises the browser
 * and `…/{id}/finish` creates the file. The browser half is
 * `uploadDigitalAsset` in `lib/api/delivery.ts`.
 */
const body = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().max(255).default(""),
    sizeBytes: z.number().int().positive(),
    siteId: z.number().int().positive().nullable().default(null),
    label: z.string().trim().max(200).nullable().default(null),
  })
  .strict();

export const POST = orgHandler(
  async (req, { session }) => {
    const input = body.parse(await req.json());
    if (!isStorageConfigured(PRIVATE_BUCKET)) return storageNotConfigured("this file");
    const started = await startUpload(session, {
      ...input,
      contentType: input.contentType || "application/octet-stream",
      label: input.label || null,
    });
    return NextResponse.json({ ...started, expiresAt: started.expiresAt.toISOString() }, { status: 201 });
  },
  { permission: "catalog.write" },
);
