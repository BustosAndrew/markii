import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JOBS, overdueAfterMs, type JobName } from "./jobs";

const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
const nameOf = (path: string) => path.replace("/api/cron/", "");

/** Only the shapes `vercel.json` uses. A new one has to be added here on purpose. */
function hoursBetween(schedule: string): number {
  if (/^\d+ \* \* \* \*$/.test(schedule)) return 1;
  if (/^\d+ \d+ \* \* \*$/.test(schedule)) return 24;
  if (/^\d+ \d+ 1 \* \*$/.test(schedule)) return 31 * 24;
  throw new Error(`Unknown schedule ${schedule}`);
}

describe("JOBS", () => {
  it("lists exactly what Vercel runs, and how often", () => {
    expect(crons.map((c) => nameOf(c.path)).sort()).toEqual(Object.keys(JOBS).sort());
    for (const c of crons) expect(JOBS[nameOf(c.path) as JobName].everyHours, c.path).toBe(hoursBetween(c.schedule));
  });

  it.each(Object.keys(JOBS))("%s records its runs", (job) => {
    const route = `app/api/cron/${job}/route.ts`;
    expect(existsSync(route)).toBe(true);
    expect(readFileSync(route, "utf8")).toMatch(new RegExp(`recordRun\\(\\s*"${job}"`));
  });

  it("reports a daily job missed today, and not one that ran today", () => {
    const report = crons.find((c) => c.path.endsWith("/job-report"))!;
    const at = (schedule: string) => Number(schedule.split(" ")[1]) + Number(schedule.split(" ")[0]) / 60;
    for (const c of crons) {
      const job = nameOf(c.path) as JobName;
      if (job === "job-report" || JOBS[job].everyHours !== 24) continue;
      const hoursAgo = at(report.schedule) - at(c.schedule);
      expect(hoursAgo, `${job} must run before the report`).toBeGreaterThan(0);
      expect(hoursAgo * 3_600_000).toBeLessThan(overdueAfterMs(job));
      expect((hoursAgo + 24) * 3_600_000).toBeGreaterThan(overdueAfterMs(job));
    }
  });
});
