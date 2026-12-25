import { NextResponse } from "next/server";
import { sweepClosedAccounts } from "@/lib/account/erase";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/account-erasure` (§25) — deletes the data of accounts whose
 * owner closed them 30 days ago (D70).
 *
 * If it never runs, a closed account stays closed and its data waits. Mints no
 * actor: see `sweepClosedAccounts`.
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
  /** It emails Markii its own problems, so only stopping altogether is reported here. */
  const result = await recordRun("account-erasure", request, () => sweepClosedAccounts(new Date(), { onlyOrgId }), () => []);
  return NextResponse.json({ ok: true, ...result });
}
