/**
 * A moment as an email writes it: "October 3, 2026 at 2:30 AM UTC".
 *
 * Nobody's time zone is known when mail is sent, and a bare date is the wrong day for
 * part of the world. "Cancel before October 3" costs a member in Los Angeles money
 * when the payment is taken on the evening of the 2nd. So the time and its zone are
 * always said, and every date in an email goes through here.
 */
export function mailMoment(at: Date, locale = "en-US"): string {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  })
    .format(at)
    // Some versions put a narrow space before AM and PM, which old mail apps draw as a box.
    .replace(/\u202f/g, " ");
}
