import { NextResponse } from "next/server";
import { sweepFirstChargeReminders } from "@/lib/commerce/first-charge-reminders";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/membership-reminders` (§25, D116) — hourly: emails members who
 * started free, a week before their first payment. It reads Stripe and sends mail,
 * and moves no money, so it checks `CRON_SECRET` and mints no actor.
 *
 * Answers `200` with counts even when sends fail: the next hour tries those again.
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
  return NextResponse.json(await recordRun("membership-reminders", request, () => sweepFirstChargeReminders(), (r) => r.problems));
}
