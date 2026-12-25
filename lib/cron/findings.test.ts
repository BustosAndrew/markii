import { describe, expect, it } from "vitest";
import { jobReport } from "../email/templates";
import { jobFindings, type Run } from "./findings";
import { JOBS } from "./jobs";

const NOW = new Date("2026-12-26T11:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const run = (job: string, over: Partial<Run> = {}): Run => ({ job, startedAt: ago(60), finishedAt: ago(59), problems: [], ...over });
const allRecent = new Map(Object.keys(JOBS).map((j) => [j, ago(60)]));
const find = (over: Partial<Parameters<typeof jobFindings>[0]> = {}) =>
  jobFindings({ now: NOW, runs: [], lastStart: allRecent, watchingSince: ago(60 * 24 * 60), ...over });

describe("jobFindings", () => {
  it("says nothing on a good day", () => {
    expect(find({ runs: Object.keys(JOBS).map((j) => run(j)) })).toEqual([]);
  });

  it("reports what a run said went wrong, once however often it repeats", () => {
    const runs = [1, 2, 3].map(() => run("payments", { problems: ["Stripe did not answer."] }));
    expect(find({ runs })).toEqual([{ title: JOBS.payments.title, lines: ["Stripe did not answer. (3 times)"] }]);
  });

  it("reports a run that was cut off, but not one still going", () => {
    expect(find({ runs: [run("billing", { finishedAt: null })] })[0].lines).toEqual(["It started and never finished."]);
    expect(find({ runs: [run("billing", { startedAt: ago(4), finishedAt: null })] })).toEqual([]);
  });

  it("reports a job that has not run when it should have", () => {
    const lastStart = new Map(allRecent).set("storage-cleanup", ago(30 * 60));
    expect(find({ lastStart })).toEqual([
      { title: JOBS["storage-cleanup"].title, lines: ["It has not run since 2026-12-25 05:00 UTC."] },
    ]);
  });

  it("reports a job that never ran, only once it has had the chance to", () => {
    const lastStart = new Map(allRecent);
    lastStart.delete("billing");
    expect(find({ lastStart, watchingSince: ago(60 * 24 * 5) })).toEqual([]);
    expect(find({ lastStart, watchingSince: ago(60 * 24 * 40) })[0].lines[0]).toMatch(/never run/);
    expect(find({ lastStart: new Map(), watchingSince: null })).toEqual([]);
  });
});

it("writes the report so an error message cannot become markup", () => {
  const mail = jobReport([
    { title: "Paid, with no order", lines: ["<img src=x> & co"] },
    { title: "Monthly billing", lines: Array.from({ length: 40 }, (_, i) => `org ${i}`) },
  ]);
  expect(mail.subject).toBe("Markii: Paid, with no order and 1 more to check");
  expect(mail.html).toContain("&lt;img src=x&gt; &amp; co");
  expect(mail.html).not.toContain("<img src=x>");
  expect(mail.text).toContain("and 15 more");
});
