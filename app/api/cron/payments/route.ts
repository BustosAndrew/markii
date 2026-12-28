import { NextResponse } from "next/server";
import { sweepLostPayments } from "@/lib/commerce/lost-payments";
import { tellAboutPendingPayments } from "@/lib/commerce/pending-payments";
import { sweepExpiredReservations } from "@/lib/commerce/reservations";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/payments` (§25) — finds card payments that went through and left
 * no order, and makes the order (D75).
 *
 * A backstop: Stripe's own retries do this first. Mints no actor: it completes a
 * checkout exactly as the webhook does, once Stripe says it was paid.
 *
 * It follows bank payments that take days, keeps their stock, and emails the shopper
 * and the merchant (D169).
 *
 * It also gives back in the ledger what expired checkouts held (D78), as
 * `holdsReleased`, so a merchant's "committed" does not wait for the next checkout.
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
  const result = await recordRun(
    "payments",
    request,
    async () => {
      const lost = await sweepLostPayments(new Date(), { onlyOrgId });
      // After Stripe was asked, so nobody is told "on its way" about one that has just arrived.
      const told = await tellAboutPendingPayments(new Date(), { onlyOrgId });
      return {
        ...lost,
        pendingTold: told.told,
        problems: [...lost.problems, ...told.problems],
        holdsReleased: await releaseExpiredHolds(),
      };
    },
    (r) => [...r.problems, ...(r.holdsReleased === null ? ["Stock held by expired checkouts could not be given back."] : [])],
  );
  return NextResponse.json({ ok: true, ...result });
}

/** Up to 5,000 checkouts an hour. Null when it failed, which must not undo the search for payments. */
async function releaseExpiredHolds(): Promise<number | null> {
  try {
    let released = 0;
    for (let i = 0; i < 50; i++) {
      const n = await sweepExpiredReservations();
      if (n === 0) break;
      released += n;
    }
    return released;
  } catch (e) {
    console.error("[cron] releasing expired holds failed", e);
    return null;
  }
}
