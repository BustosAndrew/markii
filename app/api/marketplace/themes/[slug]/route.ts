import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { marketplaceTheme } from "@/lib/marketplace/queries";

/** `GET /api/marketplace/themes/:slug` (D54) — one approved theme, or one the caller's org bought and can still install. */
export const GET = orgHandler(
  async (_req, { params, orgId }) => {
    const { slug } = await params;
    return NextResponse.json(await marketplaceTheme(slug, orgId));
  },
  { permission: "cms.read" },
);
