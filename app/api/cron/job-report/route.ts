import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { gatherFindings, sendJobReport } from "@/lib/cron/report";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/job-report` (§25) — emails Markii what went wrong since the last
 * report: jobs, Stripe events and payments with no order (D75). Sends nothing on
 * a good day.
 *
 * At 11:00, after every daily job. `?dryRun=1` shows what it would say.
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
  if (new URL(request.url).searchParams.get("dryRun") === "1") {
    return NextResponse.json({ ok: true, dryRun: true, findings: await gatherFindings(new Date()), sent: false });
  }
  const result = await recordRun("job-report", request, () => sendJobReport(), (r) => r.problems);
  return NextResponse.json({ ok: true, ...result });
}
