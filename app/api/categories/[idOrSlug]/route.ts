import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import type { Category } from "@/lib/db";
import { resolveCategory, serializeCategoryDetail } from "@/lib/queries";
import { categoryUpdateSchema } from "@/lib/validation";

export const GET = orgHandler(async (req, { params, orgId }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const category = await resolveCategory(idOrSlug, orgId, intParam(sp, "siteId"));
  return NextResponse.json(await serializeCategoryDetail(category));
});

/** Delegates to `catalog.updateCategory` (§22 rule 1). */
export const PATCH = orgHandler(async (req, { params, orgId, session }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const category = await resolveCategory(idOrSlug, orgId, intParam(sp, "siteId"));
  const input = categoryUpdateSchema.parse(await req.json());
  const outcome = await invokeAction<Category>(
    "catalog.updateCategory",
    { ...input, categoryId: category.id },
    { actor: session.actor },
  );
  return NextResponse.json(await serializeCategoryDetail(outcome.result!));
}, { permission: "catalog.write" });

/** Delegates to `catalog.deleteCategory`. */
export const DELETE = orgHandler(async (req, { params, orgId, session }) => {
  const { idOrSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const category = await resolveCategory(idOrSlug, orgId, intParam(sp, "siteId"));
  const outcome = await invokeAction<{ deleted: boolean; id: number }>(
    "catalog.deleteCategory",
    { categoryId: category.id },
    { actor: session.actor },
  );
  return NextResponse.json(outcome.result);
}, { permission: "catalog.write" });
