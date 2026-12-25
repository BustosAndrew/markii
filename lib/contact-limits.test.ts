import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { decide, windowStartFor, type RateLimitPolicy } from "./rate-limit";

const counts = new Map<string, number>();
vi.mock("./rate-limit-store", () => ({
  consumeRateLimit: async (key: string, policy: RateLimitPolicy) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return decide(counts.get(key)!, windowStartFor(new Date(), policy.windowMs), policy);
  },
}));

const { CONTACT_RATE_LIMITS, contactLimitKeys, limitContactSender, limitContactTotal } = await import("./contact-limits");

const from = (ip?: string) =>
  new Request("https://markii.shop/api/contact", { method: "POST", headers: ip ? { "x-forwarded-for": ip } : {} });
const refusal = (p: Promise<void>) => p.then(() => null, (e: unknown) => e as ApiError);

describe("contact form limits", () => {
  beforeEach(() => counts.clear());

  it("refuses an address past its limit, whatever email it gives", async () => {
    for (let i = 0; i < CONTACT_RATE_LIMITS.ip.limit; i++) {
      expect(await refusal(limitContactSender(from("198.51.100.1"), `a${i}@example.com`))).toBeNull();
    }
    const e = await refusal(limitContactSender(from("198.51.100.1"), "new@example.com"));
    expect(e).toMatchObject({ code: "RATE_LIMITED", status: 429 });
    expect(e!.message).toMatch(/^Too many messages\. Try again in \d+ minutes?, or email support@markii\.shop\.$/);
    expect(await refusal(limitContactSender(from("198.51.100.2"), "new@example.com"))).toBeNull();
  });

  it("refuses an email past its limit, whatever address and letter case it comes with", async () => {
    for (let i = 0; i < CONTACT_RATE_LIMITS.email.limit; i++) {
      expect(await refusal(limitContactSender(from(`198.51.100.${i}`), "Same@Example.com"))).toBeNull();
    }
    expect(await refusal(limitContactSender(from("198.51.100.99"), " same@example.com "))).toMatchObject({ status: 429 });
  });

  it("does not pool senders with no address or no email together", async () => {
    for (let i = 0; i < 50; i++) expect(await refusal(limitContactSender(from(), undefined))).toBeNull();
    expect(counts.size).toBe(0);
  });

  it("stops at the day's total and names the support address", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < CONTACT_RATE_LIMITS.total.limit; i++) expect(await refusal(limitContactTotal())).toBeNull();
    const e = await refusal(limitContactTotal());
    expect(e).toMatchObject({ code: "RATE_LIMITED", status: 429 });
    expect(e!.message).toContain("support@markii.shop");
  });

  it("keeps no address or email in a key", () => {
    expect(contactLimitKeys.ip("198.51.100.1")).not.toContain("198.51");
    expect(contactLimitKeys.email("person@example.com")).not.toMatch(/person|example/);
  });
});
