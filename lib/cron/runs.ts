import "server-only";

import { eq, lt } from "drizzle-orm";
import { db, jobRuns } from "../db";
import type { JobName } from "./jobs";

/** Kept long enough to look back at a bad month, then deleted by the daily report. */
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_PROBLEMS = 20;

export const wordsOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Runs a scheduled job and keeps a record of how it went, which is what the daily
 * report reads (`./report`, D75).
 *
 * The row is written **before** the work, so a run the platform cut off is there
 * as one that never finished. A job that throws is recorded and still throws.
 *
 * **A request with a query string is not recorded.** Those are a person retrying
 * one organization or trying a dry run, and would hide that the real one was missed.
 *
 * Keeping the record must never stop the job: billing matters more than its note.
 */
export async function recordRun<T>(
  job: JobName,
  request: Request,
  work: () => Promise<T>,
  problemsIn: (result: T) => string[],
): Promise<T> {
  if (new URL(request.url).search) return work();

  let id: number | null = null;
  try {
    [{ id }] = await db.insert(jobRuns).values({ job }).returning({ id: jobRuns.id });
  } catch (e) {
    console.error(`[cron] could not record that ${job} started`, e);
  }
  const finish = async (problems: string[]) => {
    if (id === null) return;
    const kept = problems.slice(0, MAX_PROBLEMS).map((p) => p.slice(0, 300));
    if (problems.length > kept.length) kept.push(`and ${problems.length - kept.length} more`);
    try {
      await db.update(jobRuns).set({ finishedAt: new Date(), problems: kept }).where(eq(jobRuns.id, id));
    } catch (e) {
      console.error(`[cron] could not record how ${job} went`, e);
    }
  };

  let result: T;
  try {
    result = await work();
  } catch (e) {
    console.error(`[cron] ${job} failed`, e);
    await finish([`Stopped with an error: ${wordsOf(e)}`]);
    throw e;
  }
  await finish(problemsIn(result));
  return result;
}

export async function forgetOldRuns(now: Date): Promise<void> {
  await db.delete(jobRuns).where(lt(jobRuns.startedAt, new Date(now.getTime() - KEEP_MS)));
}
