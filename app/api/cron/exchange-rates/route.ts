import { NextResponse } from "next/server";
import { refreshRates } from "@/lib/billing/exchange-rates";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/exchange-rates` (§25, D134) — nightly, before the sales totals: saves
 * the rates every sale is turned into US dollars with. It changes no merchant's data,
 * so it checks `CRON_SECRET` and mints no actor.
 */
export const runtime = "nodejs";
/** A sweep must never be cached — it is a mutation behind a GET. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const auth = authenticateCron(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, resolution: auth.resolution } },
      { status: auth.status },
    );
  }
  return NextResponse.json(await recordRun("exchange-rates", request, () => refreshRates(), (r) => r.problems));
}
