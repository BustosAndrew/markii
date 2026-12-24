import { NextResponse } from "next/server";
import { z } from "zod";
import { notFound } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { finishUpload } from "@/lib/commerce/file-uploads";
import { mediaQuotaFrom, mediaUsageFor } from "@/lib/commerce/media-usage";
import { db } from "@/lib/db";
import { entitlementsFor } from "@/lib/plans";

/**
 * `POST /api/digital-assets/uploads/:id/finish` (D62) — step 3: the file has
 * been sent, so check what storage holds and add it to the library. Answers
 * exactly as `POST /api/digital-assets` does, and is safe to repeat.
 */
export const POST = orgHandler(
  async (_req, { params, orgId, session }) => {
    const id = z.string().uuid().safeParse((await params).id);
    if (!id.success) throw notFound("Upload");
    const row = await finishUpload(session, id.data);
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
