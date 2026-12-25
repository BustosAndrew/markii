import { and, asc, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { boolParam, intParam, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { siteScopeForStaff } from "@/lib/tenancy";
import { db, products, type Product } from "@/lib/db";
import { sellableSql } from "@/lib/commerce/live-stock";
import { serializeProductDetail, serializeProducts } from "@/lib/queries";
import { productCreateSchema } from "@/lib/validation";

export const GET = orgHandler(async (req, { session, orgId }) => {
  const sp = new URL(req.url).searchParams;
  const { page, limit, offset } = pagination(sp);

  // Org scope first and unconditional; every filter below narrows it.
  const conds: SQL[] = [siteScopeForStaff(orgId, session.storeIds, products.siteId)];
  const q = sp.get("q");
  if (q)
    conds.push(
      or(
        ilike(products.name, `%${q}%`),
        ilike(products.slug, `%${q}%`),
        ilike(products.sku, `%${q}%`),
      )!,
    );
  const siteId = intParam(sp, "siteId");
  if (siteId != null) conds.push(eq(products.siteId, siteId));
  const categoryId = intParam(sp, "categoryId");
  if (categoryId != null) conds.push(eq(products.categoryId, categoryId));
  const enabled = boolParam(sp, "enabled");
  if (enabled !== undefined) conds.push(eq(products.enabled, enabled));
  // Buyable, as the storefront decides it: the ledger's stock where there are variants, or sold past zero.
  if (boolParam(sp, "inStock") === true) conds.push(sellableSql);
  const where = and(...conds);

  const sortMap: Record<string, SQL | ReturnType<typeof asc>> = {
    name: asc(products.name),
    priceCents: asc(products.priceCents),
    "-priceCents": desc(products.priceCents),
    createdAt: asc(products.createdAt),
    "-createdAt": desc(products.createdAt),
  };
  const orderBy = sortMap[sp.get("sort") ?? "-createdAt"] ?? desc(products.createdAt);

  const [totalRow] = await db.select({ c: count() }).from(products).where(where);
  const rows = await db
    .select()
    .from(products)
    .where(where)
    .orderBy(orderBy)
    .limit(limit)
    .offset(offset);

  return NextResponse.json({
    items: await serializeProducts(rows),
    total: Number(totalRow?.c ?? 0),
    page,
    limit,
  });
});

/** Delegates to `catalog.createProduct` (§22 rule 1). */
export const POST = orgHandler(async (req, { session }) => {
  const input = productCreateSchema.parse(await req.json());
  const outcome = await invokeAction<Product>("catalog.createProduct", input, { actor: session.actor });
  return NextResponse.json(await serializeProductDetail(outcome.result!), { status: 201 });
}, { permission: "catalog.write" });
