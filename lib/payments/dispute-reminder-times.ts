/** When a dispute's deadline is worth another email (D166). Pure, so the screens can say it. */
export const REMINDER_DAYS = [3, 1] as const;

const DAY = 86_400_000;

/**
 * How many days before the deadline the reminder due now is for, or null.
 *
 * Worked out from the deadline each time, so a deadline that moves brings its own
 * reminders. One that had passed before the dispute was opened is left out: the
 * merchant has just had the email saying there is a dispute.
 */
export function reminderDue(d: { evidenceDueAt: Date | null; openedAt: Date; remindedAt: Date | null }, now: Date): number | null {
  if (!d.evidenceDueAt || now >= d.evidenceDueAt) return null;
  const at = (days: number) => new Date(d.evidenceDueAt!.getTime() - days * DAY);
  const days = REMINDER_DAYS.findLast((n) => now >= at(n));
  if (days === undefined || at(days) <= d.openedAt || (d.remindedAt && d.remindedAt >= at(days))) return null;
  return days;
}
