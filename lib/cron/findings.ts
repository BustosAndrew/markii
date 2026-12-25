import { JOBS, overdueAfterMs, type JobName } from "./jobs";

/** What the daily report says, worked out from what was recorded. No database here. */

/** Past the five minutes a function may run, so nothing still working is called stuck. */
export const UNFINISHED_AFTER_MS = 10 * 60 * 1000;

export type Run = { job: string; startedAt: Date; finishedAt: Date | null; problems: string[] };
export type Finding = { title: string; lines: string[] };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** The same line many times over (an hourly job, one cause) is one line and a count. */
export function counted(lines: string[]): string[] {
  const seen = new Map<string, number>();
  for (const line of lines) seen.set(line, (seen.get(line) ?? 0) + 1);
  return [...seen].map(([line, n]) => (n > 1 ? `${line} (${n} times)` : line));
}

export function jobFindings(input: {
  now: Date;
  /** Runs since the last report that went out. */
  runs: Run[];
  /** Each job's latest start, however long ago. */
  lastStart: Map<string, Date>;
  /** The first run ever recorded: before it, a missing run means nothing. */
  watchingSince: Date | null;
}): Finding[] {
  const { now, runs, lastStart, watchingSince } = input;
  const out: Finding[] = [];
  for (const job of Object.keys(JOBS) as JobName[]) {
    const lines: string[] = [];
    const last = lastStart.get(job);
    const since = last ?? watchingSince;
    if (job !== "job-report" && since && now.getTime() - since.getTime() > overdueAfterMs(job)) {
      lines.push(last ? `It has not run since ${when(last)}.` : `It has never run since we began checking on ${when(since)}.`);
    }
    for (const run of runs.filter((r) => r.job === job)) {
      if (run.finishedAt) lines.push(...run.problems);
      else if (now.getTime() - run.startedAt.getTime() > UNFINISHED_AFTER_MS) {
        lines.push("It started and never finished.");
      }
    }
    if (lines.length > 0) out.push({ title: JOBS[job].title, lines: counted(lines) });
  }
  return out;
}
