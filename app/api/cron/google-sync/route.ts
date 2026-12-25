import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { MARKII_FAULT, sweepGoogleSync, type GoogleSweepResult } from "@/lib/google-merchant/run";

/**
 * `GET /api/cron/google-sync` (§25) — sends each connected merchant's products to
 * Google again, once a day.
 *
 * Hourly, so a catalogue too large for one run carries on an hour later and a
 * failure at Google's end is tried again the same day; each organization is due
 * once a day. Mints no actor: see `sweepGoogleSync`.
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
  /** One organization, for retrying it, and what lets the tests run this against a shared database. */
  const onlyOrgId = new URL(request.url).searchParams.get("orgId") || undefined;
  const result = await recordRun("google-sync", request, () => sweepGoogleSync(new Date(), { onlyOrgId }), oursToFix);
  return NextResponse.json({ ok: true, ...result });
}

/** A merchant's own key or account being refused is on their screen. Ours is a fault here, or every store stopping. */
function oursToFix(r: GoogleSweepResult): string[] {
  return r.stopped >= 3 && r.finished === 0 ? r.problems : r.problems.filter((p) => p.endsWith(MARKII_FAULT));
}
