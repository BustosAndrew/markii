import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { sweepConnections } from "@/lib/connections";

/**
 * `GET /api/cron/connections` (§25, D158) — daily: checks what Stripe sends, that
 * bounced email is reported, and that merchants' own domains still work. It sends
 * mail and writes down what it saw, so like the low-stock job it checks
 * `CRON_SECRET` and mints no actor.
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
  return NextResponse.json(await recordRun("connections", request, () => sweepConnections(), (r) => r.problems));
}
