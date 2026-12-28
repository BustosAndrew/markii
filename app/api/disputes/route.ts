import { and, asc, count, desc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { badRequest, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { db, disputes, orders, sites } from "@/lib/db";
import { getIntegration } from "@/lib/integrations";
import { DISPUTE_GROUPS, OVER_STATUSES, type DisputeGroup } from "@/lib/payments/dispute-state";
import { listedDispute, ownDisputes } from "@/lib/payments/disputes";

const over = inArray(disputes.status, OVER_STATUSES);
const needsReply = sql`${disputes.status} like '%needs_response'`;
const IN_GROUP: Record<DisputeGroup, SQL> = {
  needs_reply: needsReply,
  waiting: and(notInArray(disputes.status, OVER_STATUSES), sql`not ${needsReply}`)!,
  over,
};

/**
 * `GET /api/disputes` (§20, D165) — every dispute, membership payments included.
 * What needs a reply comes first, the nearest deadline at the top; then the newest.
 */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    const { page, limit, offset } = pagination(sp);
    const group = sp.get("group");
    if (group && !DISPUTE_GROUPS.includes(group as DisputeGroup)) throw badRequest(`group must be one of ${DISPUTE_GROUPS.join(", ")}`);
    const siteId = sp.get("siteId");
    if (siteId && !/^\d{1,9}$/.test(siteId)) throw badRequest("siteId must be a number");

    const mine = and(ownDisputes(orgId), siteId ? eq(disputes.siteId, Number(siteId)) : undefined)!;
    const [rows, [counts], stripe] = await Promise.all([
      db
        .select({ dispute: disputes, siteName: sites.name, email: orders.email, orderNumber: orders.number })
        .from(disputes)
        .leftJoin(sites, eq(sites.id, disputes.siteId))
        .leftJoin(orders, eq(orders.id, disputes.orderId))
        .where(and(mine, group ? IN_GROUP[group as DisputeGroup] : undefined))
        .orderBy(
          sql`${needsReply} desc`,
          sql`case when ${needsReply} then ${disputes.evidenceDueAt} end asc nulls last`,
          desc(disputes.openedAt),
          asc(disputes.id),
        )
        .limit(limit)
        .offset(offset),
      db
        .select({
          needs_reply: count(sql`case when ${IN_GROUP.needs_reply} then 1 end`),
          waiting: count(sql`case when ${IN_GROUP.waiting} then 1 end`),
          over: count(sql`case when ${IN_GROUP.over} then 1 end`),
        })
        .from(disputes)
        .where(mine),
      getIntegration(orgId, "stripe"),
    ]);
    return NextResponse.json({
      items: rows.map((r) => listedDispute(r, stripe?.config.managedAccountId)),
      total: group ? counts[group as DisputeGroup] : counts.needs_reply + counts.waiting + counts.over,
      page,
      limit,
      counts,
    });
  },
  { permission: "commerce.read" },
);
