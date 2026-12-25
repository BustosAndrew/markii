import { NextResponse } from "next/server";
import { z } from "zod";
import { invokeAction } from "@/lib/actions";
import { intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import type { Category } from "@/lib/db";
import { resolveCategory, serializeCategoryDetail } from "@/lib/queries";

const bodySchema = z
  .object({
    siteId: z.number().int().positive().optional(),
    includeProducts: z.boolean().default(true),
  })
  .default({ includeProducts: true });

/** Delegates to `catalog.duplicateCategory` (§22 rule 1). */
export const POST = orgHandler(async (req, { params, orgId, session }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const category = await resolveCategory(idOrSlug, orgId, intParam(sp, "siteId"));

  const raw = await req.text();
  const body = bodySchema.parse(raw ? JSON.parse(raw) : undefined);
  const outcome = await invokeAction<Category>(
    "catalog.duplicateCategory",
    { ...body, categoryId: category.id },
    { actor: session.actor },
  );
  return NextResponse.json(await serializeCategoryDetail(outcome.result!), { status: 201 });
}, { permission: "catalog.write" });
