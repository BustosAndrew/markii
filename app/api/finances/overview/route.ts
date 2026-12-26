import { and, ilike } from "drizzle-orm";
import { NextResponse } from "next/server";
import { dateRange } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { ownSites } from "@/lib/tenancy";
import { db, sites } from "@/lib/db";
import { salesOf } from "@/lib/commerce/sales";
import { pendingCountsBySite, salesStats } from "@/lib/queries";

export const GET = orgHandler(async (req, { orgId }) => {
  const sp = new URL(req.url).searchParams;
  const { from, to } = dateRange(sp);
  const q = sp.get("q");

  const { bySite, ...sales } = await salesStats({ orgId, from, to });
  const pending = await pendingCountsBySite(orgId);
  const siteRows = await db
    .select({ id: sites.id, name: sites.name, slug: sites.slug })
    .from(sites)
    .where(q ? and(ownSites(orgId), ilike(sites.name, `%${q}%`)) : ownSites(orgId));

  return NextResponse.json({
    ...sales,
    sites: siteRows.map((s) => ({
      siteId: s.id,
      siteName: s.name,
      siteSlug: s.slug,
      ...salesOf(bySite, s.id),
      pendingCount: pending.get(s.id) ?? 0,
    })),
  });
});
