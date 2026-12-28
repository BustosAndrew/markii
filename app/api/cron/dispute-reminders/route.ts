import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { sweepDisputeReminders } from "@/lib/payments/dispute-reminders";

/**
 * `GET /api/cron/dispute-reminders` (§25, D166) — hourly: emails merchants with Chargeback Assist
 * before a dispute's deadline. It sends mail and writes down that it did, so like the
 * abandoned-cart job it checks `CRON_SECRET` and mints no actor.
 *
 * Answers `200` with counts even when sends fail: what was not sent is tried again
 * by the next run.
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
  return NextResponse.json(await recordRun("dispute-reminders", request, () => sweepDisputeReminders(), (r) => r.problems));
}
