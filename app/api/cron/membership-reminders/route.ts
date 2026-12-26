import { NextResponse } from "next/server";
import { sweepFirstChargeReminders } from "@/lib/commerce/first-charge-reminders";
import { sweepJoinConfirmations } from "@/lib/commerce/join-confirmations";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun, wordsOf } from "@/lib/cron/runs";

/**
 * `GET /api/cron/membership-reminders` (§25, D116, D117) — hourly: emails members who
 * started free or at a lower first price, a week before their first full payment, and
 * sends again the joining emails that did not go out. It reads Stripe and sends mail,
 * and moves no money, so it checks `CRON_SECRET` and mints no actor.
 *
 * Answers `200` with counts even when sends fail: the next hour tries those again.
 */
export const runtime = "nodejs";
/** A sweep must never be cached — it is a mutation behind a GET. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Each on its own, so one failing cannot silence the other. */
async function both() {
  const problems: string[] = [];
  const run = async <T extends { problems: string[] }>(what: string, work: () => Promise<T>) => {
    try {
      const { problems: found, ...counts } = await work();
      problems.push(...found);
      return counts;
    } catch (e) {
      console.error(`[membership-reminders] ${what}`, e);
      problems.push(`${what} stopped with an error: ${wordsOf(e)}`);
      return null;
    }
  };
  const joined = await run("Joining emails", () => sweepJoinConfirmations());
  const reminders = await run("Payment reminders", () => sweepFirstChargeReminders());
  return { joined, reminders, problems };
}

export async function GET(request: Request) {
  const auth = authenticateCron(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, resolution: auth.resolution } },
      { status: auth.status },
    );
  }
  return NextResponse.json(await recordRun("membership-reminders", request, both, (r) => r.problems));
}
