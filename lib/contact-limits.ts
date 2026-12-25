import "server-only";

import { createHash } from "node:crypto";
import { ApiError } from "./api";
import { requestContextFrom } from "./auth/request-context";
import { retryCopy } from "./auth/rate-limits";
import { limitFromEnv, rateLimitHeaders, type RateLimitDecision, type RateLimitPolicy } from "./rate-limit";
import { consumeRateLimit } from "./rate-limit-store";

/**
 * Limits on Markii's own contact form (D79).
 *
 * Anyone can post to it, and each accepted post is an email from the same Resend
 * account that carries sign-in codes, invoices and new order notices. The hidden
 * field only stops a script that fills in every input it finds.
 *
 * - **Per client address** and **per sender email**, counted before the message is
 *   checked, so a script sending rubbish is counted too.
 * - **In total, per UTC day**, counted only for a message about to be sent. This is
 *   what holds when a script changes address and email every time. Refused requests
 *   never reach it, so rubbish cannot use it up.
 *
 * Every refusal names the support address: someone who needs help must still have a
 * way to ask for it.
 *
 * Overridable by env for an incident (`CONTACT_RATE_LIMIT_*`), never below one.
 * Fails open, like every other limit.
 */
export const CONTACT_RATE_LIMITS: { ip: RateLimitPolicy; email: RateLimitPolicy; total: RateLimitPolicy } = {
  ip: { limit: limitFromEnv("CONTACT_RATE_LIMIT_IP", 5), windowMs: 60 * 60_000 },
  email: { limit: limitFromEnv("CONTACT_RATE_LIMIT_EMAIL", 3), windowMs: 60 * 60_000 },
  total: { limit: limitFromEnv("CONTACT_RATE_LIMIT_TOTAL", 100), windowMs: 24 * 60 * 60_000 },
};

/** Keys hold a hash: the counter table is not a list of who wrote to us. */
function digest(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 32);
}
export const contactLimitKeys = {
  ip: (ip: string) => `contact:ip:${digest(ip)}`,
  email: (email: string) => `contact:email:${digest(email.trim().toLowerCase())}`,
  total: "contact:total",
};

function refused(message: string, decision: RateLimitDecision, policy: RateLimitPolicy): ApiError {
  return new ApiError(
    "RATE_LIMITED",
    429,
    message,
    { retryAfterSeconds: decision.retryAfterSeconds },
    rateLimitHeaders(decision, policy),
  );
}

/** Counts this attempt against its address and sender. Call it before checking the message. */
export async function limitContactSender(req: Request, email: unknown): Promise<void> {
  const { ip } = requestContextFrom(req);
  const checks: [string, RateLimitPolicy][] = [];
  if (ip) checks.push([contactLimitKeys.ip(ip), CONTACT_RATE_LIMITS.ip]);
  if (typeof email === "string" && email.includes("@")) {
    checks.push([contactLimitKeys.email(email), CONTACT_RATE_LIMITS.email]);
  }
  for (const [key, policy] of checks) {
    const decision = await consumeRateLimit(key, policy);
    if (!decision.allowed) {
      throw refused(`Too many messages. ${retryCopy(decision).slice(0, -1)}, or email support@markii.shop.`, decision, policy);
    }
  }
}

/** Counts one message about to be emailed against the day's total. */
export async function limitContactTotal(): Promise<void> {
  const decision = await consumeRateLimit(contactLimitKeys.total, CONTACT_RATE_LIMITS.total);
  if (decision.allowed) return;
  // Logged because one person cannot reach this: it is a flood, or a limit set too low.
  console.error("[contact] daily total reached, refusing messages until the next UTC day");
  throw refused(
    "We cannot take more messages through this form today. Please email support@markii.shop.",
    decision,
    CONTACT_RATE_LIMITS.total,
  );
}
