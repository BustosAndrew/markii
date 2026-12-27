import { NextResponse } from "next/server";
import { retryTaxFilings } from "@/lib/commerce/tax-filing";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/tax-filing` (§25, D121) — hourly: puts on merchants' Stripe Tax
 * reports the sales and refunds that did not get there when they happened, and
 * tells the merchant about any still missing after a day. It moves no money, so
 * it checks `CRON_SECRET` and mints no actor.
 */
export const runtime = "nodejs";
/** A sweep must never be cached — it is a mutation behind a GET. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const auth = authenticateCron(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, resolution: auth.resolution } },
      { status: auth.status },
    );
  }
  return NextResponse.json(await recordRun("tax-filing", request, () => retryTaxFilings(), (r) => r.problems));
}
