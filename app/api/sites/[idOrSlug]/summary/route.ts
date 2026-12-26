import { NextResponse } from "next/server";
import { daysAgo } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { resolveSite, salesStats, trafficStats } from "@/lib/queries";

export const GET = orgHandler(async (_req, { params, orgId }) => {
  const { idOrSlug } = await params;
  const site = await resolveSite(idOrSlug, orgId);

  const traffic = await trafficStats({ orgId, siteId: site.id });
  const { sales, orderCount, testOrderCount } = await salesStats({ orgId, siteId: site.id });
  const lately = await salesStats({ orgId, siteId: site.id, from: daysAgo(7) });

  return NextResponse.json({
    traffic: { total: traffic.total, last7d: traffic.last7d, byDay: traffic.byDay },
    purchases: { count: orderCount, last7d: lately.orderCount },
    sales,
    testOrderCount,
  });
});
