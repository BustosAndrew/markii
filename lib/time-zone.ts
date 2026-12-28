/**
 * Which moments a day covers in someone's time zone.
 *
 * The dashboard shows every order's time in the viewer's own zone, so a date
 * filter has to mean that person's day: an order placed on the evening of
 * October 2 in Los Angeles is already October 3 in UTC.
 */

/** Set in the browser (`components/dashboard/time-zone-cookie.tsx`), which is the only place that knows. A preference: it grants nothing. */
export const TIME_ZONE_COOKIE = "markii-time-zone";

const HOUR = 60 * 60 * 1000;

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Reads the clock on the wall in `timeZone` at a moment, written as if it were UTC. */
function wallClockIn(timeZone: string): (at: number) => number {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  return (at) => {
    const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, Number(p.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  };
}

/**
 * The first moment of `day` (`2026-10-02`) in `timeZone`.
 *
 * Not always midnight: where the clocks go forward at midnight, that day starts at
 * 01:00. So each offset in use around the day is tried, and the earliest moment
 * that really falls on it wins.
 */
export function startOfDay(day: string, timeZone: string): Date {
  const wallClock = wallClockIn(timeZone);
  const midnight = Date.parse(`${day}T00:00:00Z`);
  const starts = [-24, 0, 24].map((hours) => {
    const near = midnight + hours * HOUR;
    return midnight - (wallClock(near) - near);
  });
  const onTheDay = starts.filter((at) => new Date(wallClock(at)).toISOString().startsWith(day));
  return new Date(Math.min(...(onTheDay.length > 0 ? onTheDay : starts)));
}

/** The last millisecond of `day` in `timeZone`. A day is 23 or 25 hours long when the clocks change. */
export function endOfDay(day: string, timeZone: string): Date {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 24 * HOUR).toISOString().slice(0, 10);
  return new Date(startOfDay(next, timeZone).getTime() - 1);
}
