import { NextResponse } from "next/server";
import { salesFunnel } from "@/lib/analytics/funnel";
import { dateRange, intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";

/** `GET /api/analytics/funnel` (§14, D161): from looking at a product to buying it, and where shoppers came from. */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    return NextResponse.json(await salesFunnel({ orgId, siteId: intParam(sp, "siteId"), ...dateRange(sp) }));
  },
  { permission: "analytics.read" },
);
