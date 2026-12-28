import { NextResponse } from "next/server";
import { z } from "zod";
import { invokeAction } from "@/lib/actions";
import { intParam, parseJson } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import type { NotCopied } from "@/lib/actions/definitions/catalog";
import type { Category } from "@/lib/db";
import { resolveCategory, serializeCategoryDetail } from "@/lib/queries";

const bodySchema = z
  .object({
    siteId: z.number().int().positive().optional(),
    includeProducts: z.boolean().default(true),
  })
  .default({ includeProducts: true });

/** Delegates to `catalog.duplicateCategory` (§22 rule 1). The copy is hidden; `notCopied` says what its products were made without (D145). */
export const POST = orgHandler(async (req, { params, orgId, session }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const category = await resolveCategory(idOrSlug, orgId, intParam(sp, "siteId"));

  const raw = await req.text();
  const body = bodySchema.parse(raw ? parseJson(raw) : undefined);
  const outcome = await invokeAction<Category & { notCopied: NotCopied[] }>(
    "catalog.duplicateCategory",
    { ...body, categoryId: category.id },
    { actor: session.actor },
  );
  const { notCopied, ...copy } = outcome.result!;
  return NextResponse.json({ ...(await serializeCategoryDetail(copy)), notCopied }, { status: 201 });
}, { permission: "catalog.write" });
