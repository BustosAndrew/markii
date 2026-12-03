import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { translationOverview } from "@/lib/i18n/status";
import { resolveSite } from "@/lib/queries";

/**
 * `GET /api/sites/:idOrSlug/translations` — the store's languages and every
 * translation it holds, with how complete and how current each one is
 * (migration 0057, `docs/API.md` §30). Writes are actions:
 * `translations.setLanguages`, `translations.setCatalog`,
 * `translations.setContent`.
 */
export const GET = orgHandler(
  async (_req, { params, orgId }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    return NextResponse.json(await translationOverview(site), { headers: { "cache-control": "no-store" } });
  },
  { permission: "cms.read" },
);
