import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { collectionCount, storefrontMembersOf } from "@/lib/storefront/catalogue";
import { collectionJson, pageParams, PRODUCT_PAGE_MAX, productJson, READ_API_HEADERS } from "@/lib/storefront/read-api";
import { loadReadableSite } from "@/lib/storefront/read-api-server";

/**
 * `GET /api/collections/{handle}?limit=&offset=` on a storefront host (D53) — a
 * published collection and its products in the merchant's order, rules
 * evaluated, enabled only: `storefrontMembersOf`, the same lookup the
 * collection page and the renderer's `membersOf` use. An unpublished
 * collection is a 404, exactly as its page is. `total` and `next` are as on
 * `GET /api/products` (D144).
 */
export const GET = handler(async (req, { params }) => {
  const { site, handle } = await params;
  const data = await loadReadableSite(site);
  const collection = data.colls.find((c) => c.handle === handle);
  if (!collection) throw notFound("Collection");
  const { limit, offset } = pageParams(new URL(req.url).searchParams, PRODUCT_PAGE_MAX);
  const [total, members] = await Promise.all([
    collectionCount(collection),
    storefrontMembersOf(data, collection, limit, offset),
  ]);
  return NextResponse.json(
    {
      collection: collectionJson(data, collection),
      total,
      limit,
      offset,
      next: offset + limit < total ? offset + limit : null,
      products: members.map((p) => productJson(data, p)),
    },
    { headers: READ_API_HEADERS },
  );
});
