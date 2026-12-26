import { count, desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { boolParam, dateRange, intParam, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { customerListFilters, customerTotals, ordersByCustomer } from "@/lib/commerce/customer-list";
import { customers, db } from "@/lib/db";

/**
 * `GET /api/customers` (§18.3). Creation goes through `customers.create`, and the
 * same list as a file through `customers.export`.
 *
 * What each customer bought is computed here rather than stored: a denormalised
 * total drifts after the first refund, and a customer list that disagrees with the
 * orders list is worse than one extra query.
 */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    const { page, limit, offset } = pagination(sp);
    const where = customerListFilters(orgId, {
      siteId: intParam(sp, "siteId"),
      q: sp.get("q") ?? undefined,
      acceptsMarketing: boolParam(sp, "acceptsMarketing"),
      ...dateRange(sp),
    });

    const [totalRow] = await db.select({ c: count() }).from(customers).where(where);
    const rows = await db
      .select()
      .from(customers)
      .where(where)
      .orderBy(desc(customers.createdAt), desc(customers.id))
      .limit(limit)
      .offset(offset);
    const bought = await ordersByCustomer(rows.map((r) => r.id));

    return NextResponse.json({
      items: rows.map((c) => ({
        ...c,
        ...customerTotals(bought.get(c.id)),
        marketingConsentAt: c.marketingConsentAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
      total: Number(totalRow?.c ?? 0),
      page,
      limit,
    });
  },
  { permission: "commerce.read" },
);
