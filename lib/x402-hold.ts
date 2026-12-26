import type { PaymentProviders } from "./db";

/**
 * **x402 is on hold (D87, owner, 2026-12-25)**: no store offers it, no checkout takes
 * it and it cannot be switched on, until the owner makes it live. It settled on a test
 * network, so an order it paid for brought in no money.
 *
 * It still runs where payments are only pretend, which is how the integration tests buy.
 *
 * To make it live, change this function, and first: move `lib/x402.ts` to a real
 * network, store the network on each order (`lib/commerce/sales.ts` and `environmentFor`
 * call every x402 order a test), and tie each payment to one order and a recent block.
 */
export function x402Available(): boolean {
  return process.env.DEMO_SKIP_PAYMENT_VERIFICATION === "1" && process.env.VERCEL_ENV !== "production";
}

export const X402_ON_HOLD_MESSAGE = "x402 (USDC) payments are not available yet.";

/** What a store offers: its own choice, less a rail nobody can use. The stored choice is kept. */
export function withoutHeldRails<T extends PaymentProviders>(rails: T): T {
  return rails.x402 && !x402Available() ? { ...rails, x402: false } : rails;
}
