import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { marketplaceThemes } from "@/lib/marketplace/queries";

/**
 * `GET /api/marketplace/themes` (D54) — every approved theme in the
 * marketplace, with whether the caller's org owns it (bought, free, or its
 * own). Any member may browse; buying and installing have their own
 * permissions.
 */
export const GET = orgHandler(
  async (_req, { orgId }) => NextResponse.json({ items: await marketplaceThemes(orgId) }),
  { permission: "cms.read" },
);
