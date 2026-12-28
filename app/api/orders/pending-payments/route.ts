import { and, asc, count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { badRequest, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { pendingPayments } from "@/lib/commerce/payable-checkouts";
import { checkoutSessions as s, db, sites } from "@/lib/db";
import { siteScope } from "@/lib/tenancy";

/**
 * `GET /api/orders/pending-payments` (§13, D169): bank payments that were accepted at
 * checkout and have not arrived, oldest first. None of them is an order yet.
 */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    const { page, limit, offset } = pagination(sp);
    const siteId = sp.get("siteId");
    if (siteId && !/^\d{1,9}$/.test(siteId)) throw badRequest("siteId must be a number");
    const mine = and(siteScope(orgId, s.siteId), pendingPayments(), siteId ? eq(s.siteId, Number(siteId)) : undefined);

    const [rows, [counted]] = await Promise.all([
      db
        .select({ checkout: s, storeName: sites.name })
        .from(s)
        .innerJoin(sites, eq(sites.id, s.siteId))
        .where(mine)
        .orderBy(asc(s.paymentPendingAt), asc(s.id))
        .limit(limit)
        .offset(offset),
      db.select({ total: count() }).from(s).where(mine),
    ]);
    return NextResponse.json({
      items: rows.map(({ checkout: c, storeName }) => ({
        id: c.id,
        store: { id: c.siteId, name: storeName },
        email: c.email,
        amountMinor: c.totalMinor,
        currency: c.currency,
        items: c.lineSnapshot.map((l) => ({ title: l.title, variantTitle: l.variantTitle, quantity: l.quantity })),
        since: c.paymentPendingAt,
      })),
      total: counted.total,
      page,
      limit,
    });
  },
  { permission: "commerce.read" },
);
