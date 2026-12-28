import "server-only";

import { desc, gte, lt, sql } from "drizzle-orm";
import { after } from "next/server";
import { db, serverErrors } from "../db";
import { problemRecipient, sendPlatformMail } from "../email";
import { salesStopped } from "../email/templates";
import { windowStartFor, type RateLimitPolicy } from "../rate-limit";
import { consumeRateLimit } from "../rate-limit-store";
import { describeError, errorLines, isNotAnError, type DescribedError, type ErrorPlace } from "./describe";

/**
 * Unexpected server errors, told to Markii (D151). They used to reach a log that
 * nothing read.
 *
 * Every one is counted in `server_errors` for the daily report. One where shoppers
 * pay is also emailed at once. A refusal (`ApiError`, bad input) is an answer, not
 * an error, and never comes here.
 */

const HOUR_MS = 60 * 60 * 1000;
const KEEP_MS = 90 * 24 * HOUR_MS;
const MAX_ROWS = 200;

/** The same error is emailed again only if it is still happening six hours later. */
const SAME_ERROR: RateLimitPolicy = { limit: 1, windowMs: 6 * HOUR_MS };
/** One fault can show up as many different errors. */
const ALL_ERRORS: RateLimitPolicy = { limit: 5, windowMs: HOUR_MS };

/** Only the live site: not a developer's machine, a preview deployment, or a build. */
function watching(): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    (process.env.VERCEL_ENV === undefined || process.env.VERCEL_ENV === "production")
  );
}

/** Never throws: an error about an error must not replace the answer somebody is waiting for. */
export async function noteServerError(e: unknown, at: ErrorPlace): Promise<void> {
  // A scheduled job's failure is kept by `recordRun` and is in the same report.
  if (!watching() || at.path.startsWith("/api/cron/")) return;
  try {
    await recordServerError(e, at);
  } catch (failure) {
    console.error("[server-errors] could not note an error", failure);
  }
}

/** The same, once the answer has gone, so nobody waits for the note or the email. */
export async function noteAfterAnswer(e: unknown, at: ErrorPlace): Promise<void> {
  const note = () => noteServerError(e, at);
  try {
    after(note);
  } catch {
    // Not inside a request, so there is no answer to wait for.
    await note();
  }
}

/** What this process has emailed, for when the counters cannot be read: the database being down is itself an outage. */
const emailed = new Map<string, number>();

export async function recordServerError(
  e: unknown,
  at: ErrorPlace,
  opts: { now?: Date; send?: typeof sendPlatformMail } = {},
): Promise<DescribedError | null> {
  if (isNotAnError(e)) return null;
  const now = opts.now ?? new Date();
  const seen = describeError(e, at);
  try {
    await db
      .insert(serverErrors)
      .values({
        hour: windowStartFor(now, HOUR_MS),
        fingerprint: seen.fingerprint,
        place: seen.place,
        message: seen.message,
        stopsSales: seen.stopsSales,
      })
      .onConflictDoUpdate({
        target: [serverErrors.hour, serverErrors.fingerprint],
        set: { count: sql`${serverErrors.count} + 1` },
      });
  } catch (failure) {
    // Carries on: when nothing can be written, the email is the only way anyone hears.
    console.error("[server-errors] could not record an error", failure);
  }
  if (seen.stopsSales) await alert(seen, now, opts.send ?? sendPlatformMail);
  return seen;
}

async function alert(seen: DescribedError, now: Date, send: typeof sendPlatformMail): Promise<void> {
  const window = windowStartFor(now, SAME_ERROR.windowMs).getTime();
  if (emailed.get(seen.fingerprint) === window) return;
  emailed.set(seen.fingerprint, window);
  if (!(await consumeRateLimit(`error-alert:${seen.fingerprint}`, SAME_ERROR, now)).allowed) return;
  if (!(await consumeRateLimit("error-alerts", ALL_ERRORS, now)).allowed) return;
  const mail = await send({
    to: problemRecipient(),
    ...salesStopped({ place: seen.place, message: seen.message, store: seen.store, at: now }),
    // So servers that cannot read the counters still send one between them.
    idempotencyKey: `error-alert/${seen.fingerprint}/${window}`,
  });
  if (!mail.sent) console.error("[server-errors] could not email an alert", mail.reason);
}

/** The report's lines for every error since `from`, counted by whole hours. */
export async function serverErrorLines(from: Date): Promise<string[]> {
  const rows = await db
    .select({
      place: serverErrors.place,
      message: serverErrors.message,
      stopsSales: serverErrors.stopsSales,
      times: sql<number>`sum(${serverErrors.count})::int`,
    })
    .from(serverErrors)
    .where(gte(serverErrors.hour, windowStartFor(from, HOUR_MS)))
    .groupBy(serverErrors.place, serverErrors.message, serverErrors.stopsSales)
    .orderBy(desc(serverErrors.stopsSales), desc(sql`sum(${serverErrors.count})`))
    .limit(MAX_ROWS);
  return errorLines(rows);
}

export async function forgetOldErrors(now: Date): Promise<void> {
  await db.delete(serverErrors).where(lt(serverErrors.hour, new Date(now.getTime() - KEEP_MS)));
}
