import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { sweepLowStock } from "@/lib/email/low-stock";

/**
 * `GET /api/cron/low-stock` (§25, D81) — hourly: emails merchants what has just run
 * low or sold out. It sends mail and writes down what it saw, so like the
 * abandoned-cart job it checks `CRON_SECRET` and mints no actor.
 *
 * Answers `200` with counts even when sends fail: a retry would find the levels
 * already recorded and nothing to send.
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
  return NextResponse.json(await recordRun("low-stock", request, () => sweepLowStock(), (r) => r.problems));
}
