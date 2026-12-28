import { describe, expect, it } from "vitest";
import { dateRange } from "@/lib/api";
import { endOfDay, isTimeZone, startOfDay } from "@/lib/time-zone";

const range = (query: string) => {
  const { from, to } = dateRange(new URLSearchParams(query));
  return [from?.toISOString(), to?.toISOString()];
};

describe("a day in a time zone", () => {
  it.each([
    ["UTC", "2026-10-02", "2026-10-02T00:00:00.000Z", "2026-10-02T23:59:59.999Z"],
    ["America/Los_Angeles", "2026-10-02", "2026-10-02T07:00:00.000Z", "2026-10-03T06:59:59.999Z"],
    ["Asia/Tokyo", "2026-10-02", "2026-10-01T15:00:00.000Z", "2026-10-02T14:59:59.999Z"],
    ["Asia/Kolkata", "2026-10-02", "2026-10-01T18:30:00.000Z", "2026-10-02T18:29:59.999Z"],
    ["Pacific/Kiritimati", "2026-10-02", "2026-10-01T10:00:00.000Z", "2026-10-02T09:59:59.999Z"],
    // Clocks go forward: 23 hours. Back: 25.
    ["America/New_York", "2026-03-08", "2026-03-08T05:00:00.000Z", "2026-03-09T03:59:59.999Z"],
    ["America/New_York", "2026-11-01", "2026-11-01T04:00:00.000Z", "2026-11-02T04:59:59.999Z"],
    // Forward at midnight itself, so the day starts at 01:00.
    ["America/Santiago", "2026-09-06", "2026-09-06T04:00:00.000Z", "2026-09-07T02:59:59.999Z"],
    ["Asia/Beirut", "2026-03-29", "2026-03-28T22:00:00.000Z", "2026-03-29T20:59:59.999Z"],
    // Back at midnight, so 23:00 comes twice on the day before.
    ["America/Santiago", "2026-04-05", "2026-04-05T04:00:00.000Z", "2026-04-06T03:59:59.999Z"],
  ])("%s, %s", (zone, day, start, end) => {
    expect(startOfDay(day, zone).toISOString()).toBe(start);
    expect(endOfDay(day, zone).toISOString()).toBe(end);
  });

  it("leaves no gap and no overlap between days, all year", () => {
    for (const zone of ["America/Santiago", "Asia/Beirut", "America/Havana", "Australia/Lord_Howe", "Europe/London"]) {
      let day = "2026-01-01";
      let start = startOfDay(day, zone).getTime();
      for (let i = 0; i < 365; i++) {
        const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
        const end = startOfDay(next, zone).getTime();
        const hours = (end - start) / 3_600_000;
        expect(hours, `${zone} ${day}`).toBeGreaterThanOrEqual(23);
        expect(hours, `${zone} ${day}`).toBeLessThanOrEqual(25);
        day = next;
        start = end;
      }
    }
  });

  it("knows a time zone from anything else", () => {
    expect(isTimeZone("Asia/Kolkata")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
  });
});

describe("the from, to and tz filters", () => {
  it("finds an evening order under the day its time is shown as", () => {
    const placed = new Date("2026-10-03T02:30:00.000Z"); // October 2, 7:30 PM in Los Angeles
    const { from, to } = dateRange(new URLSearchParams("from=2026-10-02&to=2026-10-02&tz=America/Los_Angeles"));
    expect(from! <= placed && placed <= to!).toBe(true);
  });

  it("reads days in UTC when no zone is given, as before", () => {
    expect(range("from=2026-10-01&to=2026-10-02")).toEqual(["2026-10-01T00:00:00.000Z", "2026-10-02T23:59:59.999Z"]);
  });

  it("leaves an exact time alone, whatever the zone", () => {
    expect(range("from=2026-10-01T05:00:00Z&to=2026-10-02T06:00:00Z&tz=Asia/Tokyo")).toEqual([
      "2026-10-01T05:00:00.000Z",
      "2026-10-02T06:00:00.000Z",
    ]);
  });

  it("refuses a zone it does not know, rather than answering for another day", () => {
    expect(() => range("from=2026-10-01&tz=Mars/Olympus")).toThrow(/tz/);
  });
});
