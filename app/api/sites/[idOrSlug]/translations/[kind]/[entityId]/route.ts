import { NextResponse } from "next/server";
import { notFound } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { TRANSLATION_KINDS, type TranslationKind } from "@/lib/i18n/content";
import { entityTranslations } from "@/lib/i18n/status";
import { resolveSite } from "@/lib/queries";

/**
 * `GET /api/sites/:idOrSlug/translations/:kind/:entityId` — one product,
 * collection, post or published builder document: every translatable field's
 * original, and per language its translation and whether it is `current`,
 * `outdated` (the original changed since) or `missing`. The translation
 * editor reads this; `translations.setCatalog` / `setContent` write it.
 */
export const GET = orgHandler(
  async (_req, { params, orgId }) => {
    const { idOrSlug, kind, entityId } = await params;
    if (!(TRANSLATION_KINDS as readonly string[]).includes(kind)) throw notFound("Translation kind");
    const id = Number(entityId);
    if (!Number.isInteger(id) || id < 1) throw notFound(kind);
    const site = await resolveSite(idOrSlug, orgId);
    const body = await entityTranslations(site, kind as TranslationKind, id);
    if (!body) throw notFound(kind === "document" ? "Published page" : kind);
    return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  },
  { permission: "cms.read" },
);
