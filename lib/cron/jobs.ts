/**
 * Every scheduled job, and how long it may go without running before that is a
 * problem (D75). `jobs.test.ts` holds this against `vercel.json` and against the
 * routes, so a job added to one and not the others fails a test instead of going
 * unwatched.
 */
export const JOBS = {
  "abandoned-carts": { title: "Abandoned cart emails", everyHours: 1 },
  "account-erasure": { title: "Deleting closed accounts", everyHours: 24 },
  billing: { title: "Monthly billing", everyHours: 31 * 24 },
  connections: { title: "Checking Stripe, email and domains", everyHours: 24 },
  "dispute-reminders": { title: "Reminders about disputes", everyHours: 1 },
  "exchange-rates": { title: "Updating exchange rates", everyHours: 24 },
  "google-sync": { title: "Google product sync", everyHours: 1 },
  "job-report": { title: "This report", everyHours: 24 },
  "low-stock": { title: "Low stock emails", everyHours: 1 },
  "membership-reminders": { title: "Emails to new members about what they pay", everyHours: 1 },
  payments: { title: "Looking for payments with no order", everyHours: 1 },
  receipts: { title: "Sending order emails that failed", everyHours: 1 },
  "storage-cleanup": { title: "Deleting unused files", everyHours: 24 },
  "t12-rollup": { title: "Nightly sales totals", everyHours: 24 },
  "tax-filing": { title: "Recording sales in Stripe Tax", everyHours: 1 },
  "trial-reminders": { title: "Trial and overdue bill emails", everyHours: 24 },
} as const;

export type JobName = keyof typeof JOBS;

/**
 * The daily jobs run between 01:00 and 09:00 and the report at 11:00, so a run
 * missed today is at least 26 hours old by then and one made today at most ten.
 */
const LATE_BY_HOURS = 1;

/** The oldest a job's last run may be. An hourly one gets a second chance first. */
export function overdueAfterMs(job: JobName): number {
  const { everyHours } = JOBS[job];
  return (everyHours === 1 ? 3 : everyHours + LATE_BY_HOURS) * 60 * 60 * 1000;
}
