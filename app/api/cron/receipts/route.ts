import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { settleWaitingOrders } from "@/lib/commerce/licence-keys";
import { sendOwedKeys } from "@/lib/email/receipts";
import { retryReceipts } from "@/lib/email/receipt-retries";

/**
 * `GET /api/cron/receipts` (§25, D85) — hourly: sends again the receipts and download
 * links that did not go out, and tells the merchant about any still missing after
 * four hours. First it gives out any free licence key an order is still owed (D97).
 * Nothing here moves money, so it checks `CRON_SECRET` and mints no actor.
 */
export const runtime = "nodejs";
/** A sweep must never be cached — it is a mutation behind a GET. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function retryAll() {
  let owed: number[] = [];
  let problem: string | null = null;
  try {
    owed = await settleWaitingOrders();
    await sendOwedKeys(owed);
  } catch (e) {
    console.error("[receipts] owed licence keys", e);
    problem = `Owed licence keys could not be given out: ${e instanceof Error ? e.message : String(e)}`;
  }
  const result = await retryReceipts();
  return { ...result, ordersGivenKeys: owed.length, problems: problem ? [problem, ...result.problems] : result.problems };
}

export async function GET(request: Request) {
  const auth = authenticateCron(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, resolution: auth.resolution } },
      { status: auth.status },
    );
  }
  return NextResponse.json(await recordRun("receipts", request, () => retryAll(), (r) => r.problems));
}
