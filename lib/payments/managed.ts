import "server-only";
import { readAccount, type ConnectAccount, type StripeAccountBody } from "./connect";
import { stripeFetch } from "../http/outbound";

/**
 * Markii Payments (D56): a Stripe account **Markii opens for the merchant**, for
 * sellers who have none and do not want to set one up.
 *
 * **It is still the merchant's money, on the merchant's account.** Nothing here
 * pools funds or routes a payment through Markii's own balance. Every charge,
 * refund and subscription runs through the same direct-charge code as a
 * merchant's own account, with the same `Stripe-Account` header and the same
 * sales fee (D4, D59).
 *
 * The four `controller` values carry the decision, and they are the reason this
 * did not need D4 reversed:
 *
 * - `fees.payer = account` — Stripe bills its own published fee to the merchant.
 *   Markii sets no rate and is charged no per-account fee. Its own sales fee is
 *   the same as on a merchant's own account (D59).
 * - `losses.payments = stripe` — **Stripe, not Markii, carries a merchant's
 *   unpaid chargebacks.** With `application` one merchant vanishing after $10,000
 *   of disputes would cost Markii decades of their subscription.
 * - `requirement_collection = stripe` — Stripe verifies identity.
 * - `stripe_dashboard.type = express` — a light Stripe dashboard of their own, so
 *   their balance is reachable even without Markii.
 *
 * Stripe requires embedded components (onboarding, account management and the
 * notification banner) in exchange for carrying losses, which is why
 * `createManagedSession` exists rather than a redirect. **The dashboard type can
 * never be changed on an existing account.**
 */

const API = "https://api.stripe.com/v1";
/** Matches the version the webhook endpoints send; reasoning in
 *  `lib/billing/stripe-billing.ts`. */
const API_VERSION = "2026-07-29.dahlia";

type Failure = { ok: false; reason: string };

async function platformPost<T>(
  path: string,
  body: URLSearchParams,
  idempotencyKey?: string,
): Promise<{ ok: true; data: T } | Failure> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return { ok: false, reason: "Markii has no Stripe credentials configured." };
  try {
    const res = await stripeFetch(`${API}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Bearer ${secret}`,
        "Stripe-Version": API_VERSION,
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: body.toString(),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (!res.ok) return { ok: false, reason: json.error?.message ?? `Stripe returned ${res.status}.` };
    return { ok: true, data: json };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Could not reach Stripe." };
  }
}

/** The body `POST /v1/accounts` is sent. Split out so the terms above are testable. */
export function managedAccountBody(input: {
  orgId: string;
  country: string;
  email: string;
  businessName: string;
}): URLSearchParams {
  return new URLSearchParams({
    country: input.country,
    email: input.email,
    "controller[fees][payer]": "account",
    "controller[losses][payments]": "stripe",
    "controller[requirement_collection]": "stripe",
    "controller[stripe_dashboard][type]": "express",
    "capabilities[card_payments][requested]": "true",
    "capabilities[transfers][requested]": "true",
    "business_profile[name]": input.businessName,
    "metadata[markii_org_id]": input.orgId,
  });
}

/**
 * Opens the account.
 *
 * Keyed on org **and country**: a retry, or a transaction that rolled back after
 * Stripe answered, gets the same account rather than a second one, while a
 * merchant who picked the wrong country can still correct it.
 */
export async function createManagedAccount(
  input: Parameters<typeof managedAccountBody>[0],
): Promise<{ ok: true; account: ConnectAccount } | Failure> {
  const created = await platformPost<StripeAccountBody>(
    "/accounts",
    managedAccountBody(input),
    `markii_managed_${input.orgId}_${input.country}`,
  );
  if (!created.ok) return created;
  if (!created.data.id) return { ok: false, reason: "Stripe returned no account id." };
  return { ok: true, account: readAccount(created.data, created.data.id) };
}

/**
 * What the embedded screens may do.
 *
 * **Refunds are off.** Markii's own refund flow also returns stock, ends
 * memberships and credits the sales meter; one issued in Stripe's screen does
 * none of that. Disputes are on, because Markii has no screen for answering one.
 */
export function managedSessionBody(accountId: string): URLSearchParams {
  const body = new URLSearchParams({ account: accountId });
  for (const component of [
    "account_onboarding",
    "account_management",
    "notification_banner",
    "payouts",
    "payments",
    "tax_settings",
    "tax_registrations",
  ]) {
    body.set(`components[${component}][enabled]`, "true");
  }
  body.set("components[payments][features][refund_management]", "false");
  body.set("components[payments][features][dispute_management]", "true");
  return body;
}

/** A short-lived secret that mounts Stripe's screens for one account. */
export async function createManagedSession(
  accountId: string,
): Promise<{ ok: true; clientSecret: string } | Failure> {
  const session = await platformPost<{ client_secret?: string }>(
    "/account_sessions",
    managedSessionBody(accountId),
  );
  if (!session.ok) return session;
  if (!session.data.client_secret) return { ok: false, reason: "Stripe returned no session." };
  return { ok: true, clientSecret: session.data.client_secret };
}
