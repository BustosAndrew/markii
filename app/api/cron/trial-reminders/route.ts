import { NextResponse } from "next/server";
import { sweepDunningNotices } from "@/lib/billing/dunning-notices";
import { orgsOutOfStanding, sweepTrialReminders } from "@/lib/billing/trial-reminders";
import { sweepSignupReview } from "@/lib/auth/signup-review-sweep";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";

/**
 * `GET /api/cron/trial-reminders` (§25) — the daily "your free month is ending"
 * sweep.
 *
 * **The third scheduled job, and it holds as little authority as the second.**
 * `/api/cron/billing` mints a `system` actor because it invokes registry actions
 * that move money; this one sends email and nothing else, so it authenticates
 * with `CRON_SECRET` and then mints no actor at all.
 *
 * **Daily, not hourly.** The warning window is three days wide, so a finer
 * schedule would find the same orgs and skip them on a claim that already
 * happened — queries spent to learn there is nothing to do. Daily also keeps the
 * mail's "ends in N days" honest: an hourly job would send at 03:00 for one
 * merchant and 04:00 for another with no difference in meaning.
 *
 * **It does not enforce anything.** Nothing here flips an account to expired —
 * standing is derived from `free_trial_ends_at` on every request
 * (`lib/billing/standing.ts`), so a storefront goes quiet at the right second
 * whether or not this job ever ran. That separation is the point: if this cron
 * is broken or unscheduled, merchants lose a *warning*, not their store, and
 * nobody is billed or blocked by a job that failed to run.
 *
 * **Since 2026-09-14 it also sends the dunning sequence** (D10) — day 0, 7 and
 * 13 of a failing renewal — for the same reason it sends the trial reminder:
 * it is the daily job that mails merchants about Markii's own billing and
 * enforces nothing. The two sweeps run in their own `try` each, so a provider
 * refusing one cannot silence the other, and each reports its own counts.
 *
 * **Since 2026-09-15 it also carries the sign-up review digest** (G12) — the
 * one mail here that goes to Markii's own inbox rather than a merchant's. The
 * sign-up rate limit refuses a burst; this is what tells a person one
 * happened. Sent only on a day with something over the threshold.
 *
 * **Answers `200` with counts even when individual sends fail.** Vercel retries
 * a non-2xx, and a retry here would re-scan orgs already claimed.
 */
export const runtime = "nodejs";
/** A sweep must never be cached — it is a mutation behind a GET. */
export const dynamic = "force-dynamic";
/** One send per org, batched at 200; ample, and short of a runaway. */
export const maxDuration = 300;

export async function GET(request: Request) {
  const auth = authenticateCron(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, resolution: auth.resolution } },
      { status: auth.status },
    );
  }

  const result = await recordRun("trial-reminders", request, daily, (r) => [
    ...r.problems,
    ...("error" in r.dunning ? [`Overdue bill emails: ${r.dunning.error}`] : r.dunning.problems),
    ...("error" in r.signupReview ? [`Sign-up review: ${r.signupReview.error}`] : []),
  ]);
  return NextResponse.json({ ok: true, ...result });
}

async function daily() {
  const result = await sweepTrialReminders();

  let dunning: Awaited<ReturnType<typeof sweepDunningNotices>> | { error: string };
  try {
    dunning = await sweepDunningNotices();
  } catch (e) {
    console.error("[cron] dunning sweep failed", e);
    dunning = { error: e instanceof Error ? e.message : String(e) };
  }
  /**
   * Reported alongside the sends because it is the number that says whether the
   * warning is doing its job. A rising count of silently-dark storefronts is the
   * failure this feature can cause, and it should not need a query to notice.
   */
  const outOfStanding = await orgsOutOfStanding();

  /**
   * The sign-up review digest (G12) rides the same daily run. It reads its own
   * table and mails Markii's own inbox, so a failure here is isolated like the
   * dunning sweep's: recorded in the response, never allowed to fail the
   * reminders that ran before it.
   */
  let signupReview: Awaited<ReturnType<typeof sweepSignupReview>> | { error: string };
  try {
    signupReview = await sweepSignupReview();
  } catch (e) {
    console.error("[cron] sign-up review failed", e);
    signupReview = { error: e instanceof Error ? e.message : String(e) };
  }

  return { ...result, outOfStanding, dunning, signupReview };
}
