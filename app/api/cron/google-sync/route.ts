import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { sweepGoogleSync } from "@/lib/google-merchant/run";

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
  return NextResponse.json({ ok: true, ...(await sweepGoogleSync(new Date(), { onlyOrgId })) });
}
