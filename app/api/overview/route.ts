import { count } from "drizzle-orm";
import { NextResponse } from "next/server";
import { daysAgo } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { ownSites } from "@/lib/tenancy";
import { db, sites } from "@/lib/db";
import { salesOf } from "@/lib/commerce/sales";
import { salesStats, trafficStats } from "@/lib/queries";

export const GET = orgHandler(async (_req, { orgId }) => {
  const siteRows = await db
    .select({ status: sites.status, c: count() })
    .from(sites)
    .where(ownSites(orgId))
    .groupBy(sites.status);
  const siteCounts = { total: 0, live: 0, draft: 0, paused: 0 };
  for (const r of siteRows) {
    const n = Number(r.c);
    siteCounts.total += n;
    siteCounts[r.status] += n;
  }

  const traffic = await trafficStats({ orgId });
  const recent = await trafficStats({ orgId, from: daysAgo(14) });
  const { bySite: sold, ...sales } = await salesStats({ orgId });

  const allSites = await db
    .select({ id: sites.id, name: sites.name, slug: sites.slug })
    .from(sites)
    .where(ownSites(orgId));
  const bySite = allSites.map((s) => ({ siteId: s.id, siteName: s.name, siteSlug: s.slug, ...salesOf(sold, s.id) }));

  return NextResponse.json({
    sites: siteCounts,
    traffic: {
      total: traffic.total,
      last7d: traffic.last7d,
      byDay: recent.byDay,
      topAgents: traffic.byAgent.slice(0, 5),
    },
    finances: { ...sales, bySite },
  });
});
