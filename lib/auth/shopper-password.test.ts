import { describe, expect, it } from "vitest";
import { PASSWORD_FRESH_MS, passwordIsFresh } from "./shopper-password";

/** What stands between a browser left signed in and the downloads somebody paid for (D40, D72). */
describe("passwordIsFresh", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  const at = (msAgo: number, method = "password") => ({ method, timestamp: Math.floor((now.getTime() - msAgo) / 1000) });

  it("accepts a password typed within the window", () => {
    expect(passwordIsFresh([at(0)], now)).toBe(true);
    expect(passwordIsFresh([at(PASSWORD_FRESH_MS)], now)).toBe(true);
  });

  it("refuses an older one, and nothing at all", () => {
    expect(passwordIsFresh([at(PASSWORD_FRESH_MS + 1000)], now)).toBe(false);
    expect(passwordIsFresh([], now)).toBe(false);
    expect(passwordIsFresh(undefined, now)).toBe(false);
  });

  it("goes by the newest password, and by no other method", () => {
    expect(passwordIsFresh([at(PASSWORD_FRESH_MS * 3), at(1000)], now)).toBe(true);
    expect(passwordIsFresh([at(1000, "otp"), at(PASSWORD_FRESH_MS * 3)], now)).toBe(false);
  });
});
