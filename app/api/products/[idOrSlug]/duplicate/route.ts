import { NextResponse } from "next/server";
import { z } from "zod";
import { invokeAction } from "@/lib/actions";
import { intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import type { Product } from "@/lib/db";
import { resolveProduct, serializeProductDetail } from "@/lib/queries";

const bodySchema = z
  .object({
    siteId: z.number().int().positive().optional(),
    categoryId: z.number().int().positive().nullish(),
  })
  .default({});

/** Delegates to `catalog.duplicateProduct` (§22 rule 1). */
export const POST = orgHandler(async (req, { params, orgId, session }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const product = await resolveProduct(idOrSlug, orgId, intParam(sp, "siteId"));

  const raw = await req.text();
  const body = bodySchema.parse(raw ? JSON.parse(raw) : undefined);
  const outcome = await invokeAction<Product>(
    "catalog.duplicateProduct",
    { ...body, productId: product.id },
    { actor: session.actor },
  );
  return NextResponse.json(await serializeProductDetail(outcome.result!), { status: 201 });
}, { permission: "catalog.write" });
