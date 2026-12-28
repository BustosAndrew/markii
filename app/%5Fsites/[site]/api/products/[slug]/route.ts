import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { productBySlug } from "@/lib/storefront/catalogue";
import { productDetailJson } from "@/lib/storefront/product-detail";
import { READ_API_HEADERS } from "@/lib/storefront/read-api";
import { loadReadableSite } from "@/lib/storefront/read-api-server";

/**
 * `GET /api/products/{slug}` on a storefront host (D53) — one enabled product
 * with its options and variants, the same reads the product page makes for its
 * variant picker, so a headless store can draw the same buy box.
 */
export const GET = handler(async (_req, { params }) => {
  const { site, slug } = await params;
  const data = await loadReadableSite(site);
  const product = await productBySlug(data, slug);
  if (!product) throw notFound("Product");

  return NextResponse.json(await productDetailJson(data, product), { headers: READ_API_HEADERS });
});
