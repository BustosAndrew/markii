import { NextResponse } from "next/server";
import { sweepLostPayments } from "@/lib/commerce/lost-payments";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/payments` (§25) — finds card payments that went through and left
 * no order, and makes the order (D75).
 *
 * A backstop: Stripe's own retries do this first. Mints no actor: it completes a
 * checkout exactly as the webhook does, once Stripe says it was paid.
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
  const result = await recordRun("payments", request, () => sweepLostPayments(new Date(), { onlyOrgId }), (r) => r.problems);
  return NextResponse.json({ ok: true, ...result });
}
