import { afterAll, describe, expect, it } from "vitest";
import { CONTACT_RATE_LIMITS, contactLimitKeys } from "@/lib/contact-limits";
import { sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Limits on Markii's own contact form (D79).
 *
 * **Every message here is too short to be accepted**, so nothing is ever emailed to
 * support, and the day's total, which is shared with the real form, is never spent.
 * That total is covered by `lib/contact-limits.test.ts`. Addresses are from
 * TEST-NET-3, which nobody real can have.
 */
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const octets = Array.from({ length: 250 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
const keys: string[] = [];

const newAddress = () => {
  const ip = `203.0.113.${octets.pop()}`;
  keys.push(contactLimitKeys.ip(ip));
  return ip;
};
const newEmail = (label: string) => {
  const email = `contact-${label}-${stamp}@example.com`;
  keys.push(contactLimitKeys.email(email));
  return email;
};
const send = (ip: string, body: unknown) =>
  fetch(`${BASE_URL}/api/contact`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const short = (email: string) => ({ name: "Test", email, message: "short" });

/** The windows are fixed hours, so a run that crosses one would start counting again. */
async function roomInWindow() {
  const left = CONTACT_RATE_LIMITS.ip.windowMs - (Date.now() % CONTACT_RATE_LIMITS.ip.windowMs);
  if (left < 15_000) await new Promise((r) => setTimeout(r, left + 500));
}

describe("contact form limits", () => {
  afterAll(async () => {
    await sql`delete from rate_limit_counters where key in ${sql(keys)}`;
  });

  it("refuses an address past its limit, counting messages it would not have sent", async () => {
    await roomInWindow();
    const ip = newAddress();
    for (let i = 0; i < CONTACT_RATE_LIMITS.ip.limit; i++) {
      // Not even JSON, on the first one: still counted, and a 400 rather than a 500.
      const res = await send(ip, i === 0 ? "not json" : short(newEmail(`ip${i}`)));
      expect(res.status).toBe(400);
    }
    const res = await send(ip, short(newEmail("ip-last")));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    const { error } = await res.json();
    expect(error.code).toBe("RATE_LIMITED");
    expect(error.message).toContain("support@markii.shop");

    expect((await send(newAddress(), short(newEmail("other")))).status).toBe(400);
  }, 60_000);

  it("refuses one sender from many addresses", async () => {
    await roomInWindow();
    const email = newEmail("same");
    for (let i = 0; i < CONTACT_RATE_LIMITS.email.limit; i++) {
      expect((await send(newAddress(), short(email))).status).toBe(400);
    }
    expect((await send(newAddress(), short(email.toUpperCase()))).status).toBe(429);
  }, 60_000);
});
