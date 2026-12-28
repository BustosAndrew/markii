import { NextResponse } from "next/server";
import { storeSearches } from "@/lib/analytics/funnel";
import { dateRange, intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";

/** `GET /api/analytics/searches` (§14, D161): what was typed into a store's search, and what found nothing. */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    return NextResponse.json(await storeSearches({ orgId, siteId: intParam(sp, "siteId"), ...dateRange(sp) }));
  },
  { permission: "analytics.read" },
);
