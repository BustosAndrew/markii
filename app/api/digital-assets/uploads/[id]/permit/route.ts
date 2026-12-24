import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { permitFor } from "@/lib/commerce/file-uploads";

/**
 * `POST /api/digital-assets/uploads/:id/permit` (D62) — step 2, called by
 * `uploadPresigned` from `@vercel/blob/client`, which is why the answer has the
 * shape it does. The path and size come from the upload's own record; what the
 * SDK sends in the body is ignored.
 */
export const POST = orgHandler(
  async (_req, { params, session }) =>
    NextResponse.json(
      { type: "blob.generate-presigned-url", presignedUrlPayload: await permitFor(session, (await params).id) },
      { headers: { "cache-control": "no-store" } },
    ),
  { permission: "catalog.write" },
);
