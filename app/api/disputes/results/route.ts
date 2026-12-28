import { and, count, eq, gte, sum } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ApiError, badRequest } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { db, disputes } from "@/lib/db";
import { disputeResults } from "@/lib/payments/dispute-results";
import { ownDisputes } from "@/lib/payments/disputes";
import { entitlementsFor } from "@/lib/plans";

const MONTHS = 12;

/** `GET /api/disputes/results` (§20, D166) — how the last 12 months' disputes ended. Part of Chargeback Assist. */
export const GET = orgHandler(
  async (req, { orgId, session }) => {
    if (!entitlementsFor(session.org).addOns.chargebackAssist) {
      throw new ApiError("ADD_ON_REQUIRED", 403, "Win rates are part of Chargeback Assist, which you can add on the Billing page.", {
        addOn: "chargebackAssist",
      });
    }
    const siteId = new URL(req.url).searchParams.get("siteId");
    if (siteId && !/^\d{1,9}$/.test(siteId)) throw badRequest("siteId must be a number");
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS, now.getUTCDate()));
    const rows = await db
      .select({
        status: disputes.status,
        reason: disputes.reason,
        currency: disputes.currency,
        replied: disputes.replied,
        count: count(),
        amountMinor: sum(disputes.amountMinor).mapWith(Number),
      })
      .from(disputes)
      .where(
        and(
          ownDisputes(orgId),
          siteId ? eq(disputes.siteId, Number(siteId)) : undefined,
          eq(disputes.livemode, true),
          gte(disputes.openedAt, from),
        ),
      )
      .groupBy(disputes.status, disputes.reason, disputes.currency, disputes.replied);
    return NextResponse.json({ from: from.toISOString(), ...disputeResults(rows) });
  },
  { permission: "commerce.read" },
);
