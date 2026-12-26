import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { retryReceipts } from "@/lib/email/receipt-retries";

/**
 * `GET /api/cron/receipts` (§25, D85) — hourly: sends again the receipts and download
 * links that did not go out, and tells the merchant about any still missing after
 * four hours. It only sends mail, so it checks `CRON_SECRET` and mints no actor.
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
  return NextResponse.json(await recordRun("receipts", request, () => retryReceipts(), (r) => r.problems));
}
