import { NextResponse } from "next/server";
import { z } from "zod";
import { invokeAction } from "@/lib/actions";
import { intParam, parseJson } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import type { NotCopied } from "@/lib/actions/definitions/catalog";
import type { Product } from "@/lib/db";
import { resolveProduct, serializeProductDetail } from "@/lib/queries";

const bodySchema = z
  .object({
    siteId: z.number().int().positive().optional(),
    categoryId: z.number().int().positive().nullish(),
  })
  .default({});

/** Delegates to `catalog.duplicateProduct` (§22 rule 1). The copy is off sale; `notCopied` says what it was made without (D145). */
export const POST = orgHandler(async (req, { params, orgId, session }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const product = await resolveProduct(idOrSlug, orgId, intParam(sp, "siteId"));

  const raw = await req.text();
  const body = bodySchema.parse(raw ? parseJson(raw) : undefined);
  const outcome = await invokeAction<Product & { notCopied: NotCopied[] }>(
    "catalog.duplicateProduct",
    { ...body, productId: product.id },
    { actor: session.actor },
  );
  const { notCopied, ...copy } = outcome.result!;
  return NextResponse.json({ ...(await serializeProductDetail(copy)), notCopied }, { status: 201 });
}, { permission: "catalog.write" });
