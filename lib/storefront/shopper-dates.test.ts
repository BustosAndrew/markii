import { beforeEach, expect, it, vi } from "vitest";
import { shopperDays } from "./shopper-dates";

let sent: Record<string, string> = {};
vi.mock("next/headers", () => ({ headers: async () => new Headers(sent) }));
beforeEach(() => {
  sent = {};
});

const placed = new Date("2026-10-03T02:30:00.000Z");

it.each([
  ["America/Los_Angeles", "en-US", "October 2, 2026"],
  ["Asia/Tokyo", "en-US", "October 3, 2026"],
  ["America/Los_Angeles", "fr-FR", "2 octobre 2026"],
])("writes the shopper's own day: %s, %s", async (zone, locale, day) => {
  sent = { "x-vercel-ip-timezone": zone };
  expect((await shopperDays(locale))(placed)).toBe(day);
});

it.each([undefined, "", "Mars/Olympus"])("uses UTC when the zone is %s", async (zone) => {
  if (zone !== undefined) sent = { "x-vercel-ip-timezone": zone };
  expect((await shopperDays("en-US"))(placed)).toBe("October 3, 2026");
});
