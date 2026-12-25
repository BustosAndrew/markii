import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import type { HostOutcome } from "@/lib/actions/definitions/sites";
import { orgHandler } from "@/lib/auth/handler";
import type { Site } from "@/lib/db";
import { resolveSite, storefrontUrl } from "@/lib/queries";

/**
 * `POST /api/sites/:idOrSlug/deploy` (§2) — publish a storefront, by delegating
 * to `sites.publish` (§22 rule 1).
 *
 * **Publishing is also when the storefront's own hostname is attached to the
 * hosting platform.** `{slug}.{ROOT_DOMAIN}` resolves through a wildcard DNS
 * record, but Vercel still rejects a hostname that is not registered to the
 * project — before `proxy.ts` runs — and issues no certificate for it. Without
 * this call the response would hand back a `storefrontUrl` that fails TLS.
 *
 * Done here rather than at creation because a draft is not meant to be
 * reachable, and every registration spends one of the project's domain slots.
 */
export const POST = orgHandler(
  async (_req, { params, orgId, session }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    const outcome = await invokeAction<{ site: Site; host: HostOutcome }>(
      "sites.publish",
      { siteId: site.id },
      { actor: session.actor },
    );
    const { site: row, host } = outcome.result!;
    return NextResponse.json({
      status: row.status,
      storefrontUrl: storefrontUrl(row),
      hostAttached: host.hostAttached,
      hostProblem: host.hostProblem,
    });
  },
  // Publishing a storefront is a write, and not one a viewer or analyst should make.
  { permission: "cms.write" },
);
