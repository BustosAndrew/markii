import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openOptOut, sealOptOut } from "./cart-reminders";

/** The link that stops a store's cart reminders (D150): private, and nobody can make one for somebody else. */

beforeEach(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "a-key-for-this-test"));
afterEach(() => vi.unstubAllEnvs());

describe("opt-out links", () => {
  it("open to the address they were made for, however it was typed", () => {
    expect(openOptOut(sealOptOut(7, " Zelda@Example.com ")!, 7)).toBe("zelda@example.com");
  });

  it("do not show the address, and are safe in a web address", () => {
    const token = sealOptOut(7, "zelda@example.com")!;
    expect(token).toMatch(/^[\w-]+$/);
    expect(Buffer.from(token, "base64url").toString("latin1")).not.toContain("zelda");
  });

  it("are worth nothing at another store, when altered, or when made up", () => {
    const token = sealOptOut(7, "zelda@example.com")!;
    expect(openOptOut(token, 8)).toBeNull();
    const altered = Buffer.from(token, "base64url");
    altered[altered.length - 1] ^= 1;
    expect(openOptOut(altered.toString("base64url"), 7)).toBeNull();
    for (const junk of ["", "x", "%%%", "a".repeat(400)]) expect(openOptOut(junk, 7)).toBeNull();
  });

  it("cannot be made without a key, so the reminder is not sent", () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(sealOptOut(7, "zelda@example.com")).toBeNull();
  });
});
