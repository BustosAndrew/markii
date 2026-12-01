import { NextResponse } from "next/server";
import { ApiError, handler } from "@/lib/api";
import { requireOperator } from "@/lib/auth/operator";
import { listingView, reviewTarget } from "@/lib/marketplace/queries";
import { signedDownloadUrl } from "@/lib/storage";

/**
 * `GET /api/admin/marketplace/:id` (D54) — one listing for review: its
 * details, the designer's live store wearing it (`demoUrl`), and a
 * five-minute link to the submitted version's package file, which a reviewer
 * can import into a store of their own to inspect.
 */
export const GET = handler(async (_req, { params }) => {
  await requireOperator();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError("NOT_FOUND", 404, "Listing not found");
  const { listing, latest, demoUrl } = await reviewTarget(id);
  const link = latest ? await signedDownloadUrl({ path: latest.packagePath, ttlSeconds: 300, downloadAs: `${listing.slug}-v${latest.version}.json` }) : null;
  return NextResponse.json(
    {
      ...listingView(listing),
      orgId: listing.orgId,
      demoUrl,
      latest: latest
        ? { version: latest.version, themeId: latest.themeId, documents: latest.documents, images: latest.images, bytes: latest.bytes, packageUrl: link?.ok ? link.url : null }
        : null,
    },
    { headers: { "cache-control": "no-store" } },
  );
});
