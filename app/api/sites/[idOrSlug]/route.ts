import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";
import type { Site } from "@/lib/db";
import { resolveSite, serializeSite } from "@/lib/queries";
import { assertNoRedirectedSiteFields, siteUpdateSchema } from "@/lib/validation";

export const GET = orgHandler(async (_req, { params, orgId }) => {
  const { idOrSlug } = await params;
  const site = await resolveSite(idOrSlug, orgId);
  return NextResponse.json(await serializeSite(site));
});

/** `PATCH /api/sites/:idOrSlug` — delegates to `sites.update` (§22 rule 1). */
export const PATCH = orgHandler(
  async (req, { params, orgId, session }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    const body = await req.json();
    // Refused by name, not stripped — see SITE_FIELDS_ELSEWHERE.
    assertNoRedirectedSiteFields(body);
    const outcome = await invokeAction<Site>(
      "sites.update",
      { ...siteUpdateSchema.parse(body), siteId: site.id },
      { actor: session.actor },
    );
    return NextResponse.json(await serializeSite(outcome.result!));
  },
  { permission: "cms.write" },
);

/**
 * `DELETE /api/sites/:idOrSlug` — delegates to `sites.delete` (D65).
 *
 * `high` with step-up: a signed-in person needs a fresh second factor
 * (`403 MFA_REQUIRED`), and an API token is refused
 * (`403 HUMAN_APPROVAL_REQUIRED`) — it may dry-run the action to see what
 * would be lost.
 */
export const DELETE = orgHandler(
  async (_req, { params, orgId, session }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    const outcome = await invokeAction<{ deleted: boolean; id: number }>(
      "sites.delete",
      { siteId: site.id },
      { actor: session.actor },
    );
    return NextResponse.json({ deleted: outcome.result!.deleted, id: outcome.result!.id });
  },
  { permission: "cms.write" },
);
