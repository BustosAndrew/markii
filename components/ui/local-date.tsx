"use client";

import { useSyncExternalStore } from "react";

/**
 * Dates from the API arrive as UTC ISO strings. Format them in the viewer's
 * own timezone (browser default) — California sees PDT/PST, New York EST/EDT,
 * etc. — rather than printing `…Z` or assuming the server's zone.
 *
 * The server cannot know that zone, so it writes the date in UTC and the browser
 * swaps in the local one once React has loaded. **Formatting a date while
 * rendering, without these, breaks the page**: the browser's text differs from the
 * server's, and React throws the whole page away and draws it again. A test
 * (`local-date.test.tsx`) refuses it.
 *
 * Note: `dateStyle` / `timeStyle` cannot be combined with `timeZoneName` in
 * Intl — that throws "Invalid option". Use discrete field options instead.
 */

type DateValue = string | Date;

function asDate(value: DateValue): Date | null {
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

const dateOpts: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZoneName: "short",
};

const dateTimeOpts: Intl.DateTimeFormatOptions = {
  ...dateOpts,
  hour: "numeric",
  minute: "2-digit",
};

/** `short`: 10/3/2026, for tables and running text, where naming the zone each time is noise. */
const shortDateOpts: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "numeric",
  day: "numeric",
};

const shortDateTimeOpts: Intl.DateTimeFormatOptions = {
  ...shortDateOpts,
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
};

const neverChanges = () => () => {};

function useLocalText(date: Date | null, opts: Intl.DateTimeFormatOptions): string {
  return useSyncExternalStore(
    neverChanges,
    () => date?.toLocaleString(undefined, opts) ?? "",
    // Also what the browser draws first, so it must come out the same there: some
    // versions put a narrow space before AM and PM, and others an ordinary one.
    () => date?.toLocaleString("en-US", { ...opts, timeZone: "UTC" }).replace(/\u202f/g, " ") ?? "",
  );
}

/**
 * The viewer's own date as plain text, for a message set in an event handler or a
 * dialog that starts closed. Never for anything the server draws.
 */
export function localDateText(value: DateValue): string {
  return asDate(value)?.toLocaleString(undefined, shortDateOpts) ?? String(value);
}

/**
 * The viewer's own day as `2026-10-03`, which is what a date box holds. A form filled
 * from the UTC day and saved in local time moves the date a day on every save.
 */
export function useLocalDay(value: string | null | undefined): string {
  const date = value ? asDate(value) : null;
  return useSyncExternalStore(
    neverChanges,
    () => {
      if (!date) return "";
      const two = (n: number) => String(n).padStart(2, "0");
      return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
    },
    () => date?.toISOString().slice(0, 10) ?? "",
  );
}

type Props = {
  value: DateValue | null | undefined;
  fallback?: string;
  short?: boolean;
};

export function LocalDateTime({ value, fallback = "—", short = false }: Props) {
  const date = value == null ? null : asDate(value);
  const text = useLocalText(date, short ? shortDateTimeOpts : dateTimeOpts);
  return <>{date ? text : fallback}</>;
}

export function LocalDate({ value, fallback = "—", short = false }: Props) {
  const date = value == null ? null : asDate(value);
  const text = useLocalText(date, short ? shortDateOpts : dateOpts);
  return <>{date ? text : fallback}</>;
}

/** Inclusive-looking range in the viewer's local timezone. */
export function LocalDateRange({
  start,
  end,
  withTime = false,
}: {
  start: DateValue;
  end: DateValue;
  /** Include clock time when the bounds are not just calendar midnights. */
  withTime?: boolean;
}) {
  const a = asDate(start);
  const b = asDate(end);
  const opts = withTime ? dateTimeOpts : dateOpts;
  const from = useLocalText(a, opts);
  const to = useLocalText(b, opts);
  if (!a || !b) {
    return (
      <>
        {String(start)} to {String(end)}
      </>
    );
  }
  return (
    <>
      {from}
      {" – "}
      {to}
    </>
  );
}
