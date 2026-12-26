import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutHeldRails, x402Available } from "./x402-hold";

afterEach(() => vi.unstubAllEnvs());

describe("the x402 hold", () => {
  it("takes x402 away from every store and leaves card alone", () => {
    vi.stubEnv("DEMO_SKIP_PAYMENT_VERIFICATION", "");
    expect(x402Available()).toBe(false);
    expect(withoutHeldRails({ x402: true, stripe: true, agentCheckout: false })).toEqual({ x402: false, stripe: true, agentCheckout: false });
  });

  it("is lifted only where payments are pretend, and never in production", () => {
    vi.stubEnv("DEMO_SKIP_PAYMENT_VERIFICATION", "1");
    vi.stubEnv("VERCEL_ENV", "");
    expect(withoutHeldRails({ x402: true, stripe: true }).x402).toBe(true);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(withoutHeldRails({ x402: true, stripe: true }).x402).toBe(false);
  });
});
