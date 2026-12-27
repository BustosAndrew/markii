import { NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { pageParams, productFilter, productJson, READ_API_HEADERS } from "@/lib/storefront/read-api";
import { productSlice } from "@/lib/storefront/catalogue";
import { loadReadableSite } from "@/lib/storefront/read-api-server";

/**
 * `GET /api/products?limit=&offset=` on a storefront host (D53) — the enabled
 * catalogue, oldest first so pages are stable while a merchant adds products.
 * `next` is the offset of the following page, or null at the end.
 *
 * `ids=1,2`, `categoryIds=3,4` and `slug=` narrow it (D144), so an exported store
 * asks for what a page shows instead of the whole catalogue. `total` counts what matches.
 */
export const GET = handler(async (req, { params }) => {
  const data = await loadReadableSite((await params).site);
  const sp = new URL(req.url).searchParams;
  const { limit, offset } = pageParams(sp);
  const { total, items } = await productSlice(data, productFilter(sp), { offset, limit });
  return NextResponse.json(
    {
      total,
      limit,
      offset,
      next: offset + limit < total ? offset + limit : null,
      products: items.map((p) => productJson(data, p)),
    },
    { headers: READ_API_HEADERS },
  );
});
