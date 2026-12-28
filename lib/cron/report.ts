import "server-only";

import { and, desc, eq, gte, lt, max, min, or, sql } from "drizzle-orm";
import { checkoutSessions, db, jobRuns, sites, stripeWebhookEvents } from "../db";
import { problemRecipient, sendPlatformMail } from "../email";
import { forgetOldErrors, serverErrorLines } from "../server-errors";
import { jobReport } from "../email/templates";
import { formatMinor } from "@markii/renderer/money";
import { counted, jobFindings, UNFINISHED_AFTER_MS, type Finding } from "./findings";
import { forgetOldRuns } from "./runs";
import { PAID_WITHOUT_CHECKOUT } from "../commerce/lost-payments";

/**
 * The daily email about anything that went wrong on its own (D75): jobs that
 * failed or did not run, Stripe events that never finished, payments with no
 * order, and unexpected errors on the site (D151). It goes to Markii, never to a merchant, and **a good day sends nothing**.
 *
 * What it cannot report is itself not running.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** However long reports have been failing, this is as far back as one looks. */
const FURTHEST_BACK_MS = 14 * DAY_MS;
const MAX_ROWS = 200;

/** From the last report that went well, so a day whose email failed is covered by the next. */
async function reportFrom(now: Date): Promise<Date> {
  const [last] = await db
    .select({ at: jobRuns.startedAt })
    .from(jobRuns)
    .where(and(eq(jobRuns.job, "job-report"), sql`${jobRuns.finishedAt} is not null`, sql`${jobRuns.problems} = '[]'::jsonb`))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  const furthest = new Date(now.getTime() - FURTHEST_BACK_MS);
  return last && last.at > furthest ? last.at : furthest;
}

export async function gatherFindings(now: Date): Promise<Finding[]> {
  const from = await reportFrom(now);
  /** Something under ten minutes old last time was not yet stuck, so it is looked at again now. */
  const startedFrom = new Date(from.getTime() - UNFINISHED_AFTER_MS);
  const stuckBefore = new Date(now.getTime() - UNFINISHED_AFTER_MS);

  const [runs, latest, events, unmatched, errors] = await Promise.all([
    db
      .select()
      .from(jobRuns)
      .where(or(gte(jobRuns.finishedAt, from), and(sql`${jobRuns.finishedAt} is null`, gte(jobRuns.startedAt, startedFrom))))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1000),
    db.select({ job: jobRuns.job, last: max(jobRuns.startedAt), first: min(jobRuns.startedAt) }).from(jobRuns).groupBy(jobRuns.job),
    db
      .select({ id: stripeWebhookEvents.id, type: stripeWebhookEvents.type, status: stripeWebhookEvents.status, detail: stripeWebhookEvents.detail })
      .from(stripeWebhookEvents)
      .where(
        or(
          and(eq(stripeWebhookEvents.status, "failed"), gte(stripeWebhookEvents.processedAt, from)),
          and(
            eq(stripeWebhookEvents.status, "received"),
            gte(stripeWebhookEvents.receivedAt, startedFrom),
            lt(stripeWebhookEvents.receivedAt, stuckBefore),
          ),
          and(
            eq(stripeWebhookEvents.type, "payment_intent.succeeded"),
            eq(stripeWebhookEvents.status, "ignored"),
            gte(stripeWebhookEvents.processedAt, from),
            sql`starts_with(${stripeWebhookEvents.detail}, ${PAID_WITHOUT_CHECKOUT})`,
          ),
        ),
      )
      .orderBy(desc(stripeWebhookEvents.receivedAt))
      .limit(MAX_ROWS),
    db
      .select({
        id: checkoutSessions.id,
        store: sites.name,
        totalMinor: checkoutSessions.totalMinor,
        currency: checkoutSessions.currency,
        paymentReference: checkoutSessions.paymentReference,
      })
      .from(checkoutSessions)
      .innerJoin(sites, eq(sites.id, checkoutSessions.siteId))
      .where(gte(checkoutSessions.paymentProblemAt, from))
      .orderBy(desc(checkoutSessions.paymentProblemAt))
      .limit(MAX_ROWS),
    serverErrorLines(from),
  ]);

  const findings: Finding[] = [];
  const payments = [
    ...unmatched.map(
      (s) =>
        `${s.store}: payment ${s.paymentReference} is not the ${formatMinor(s.totalMinor, s.currency)} its checkout came to. No order was made.`,
    ),
    ...events.filter((e) => e.status === "ignored").map((e) => `${e.detail}`),
  ];
  if (payments.length > 0) findings.push({ title: "Paid, with no order", lines: counted(payments) });

  if (errors.length > 0) findings.push({ title: "Errors on the site", lines: errors });

  const failed = events.filter((e) => e.status !== "ignored");
  if (failed.length > 0) {
    findings.push({
      title: "Stripe events that did not finish",
      lines: counted(failed.map((e) => `${e.type}: ${e.status === "failed" ? e.detail : "stopped partway"} (${e.id})`)),
    });
  }

  const firsts = latest.flatMap((l) => (l.first ? [l.first.getTime()] : []));
  findings.push(
    ...jobFindings({
      now,
      runs,
      lastStart: new Map(latest.flatMap((l) => (l.last ? [[l.job, l.last] as const] : []))),
      watchingSince: firsts.length > 0 ? new Date(Math.min(...firsts)) : null,
    }),
  );
  return findings;
}

export type JobReportResult = { findings: Finding[]; sent: boolean; problems: string[] };

export async function sendJobReport(now: Date = new Date()): Promise<JobReportResult> {
  const findings = await gatherFindings(now);
  await Promise.all([forgetOldRuns(now), forgetOldErrors(now)]);
  if (findings.length === 0) return { findings, sent: false, problems: [] };

  const mail = await sendPlatformMail({ to: problemRecipient(), ...jobReport(findings) });
  return mail.sent
    ? { findings, sent: true, problems: [] }
    : { findings, sent: false, problems: [`The report could not be emailed: ${mail.reason}`] };
}
