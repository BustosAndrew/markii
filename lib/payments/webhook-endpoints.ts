import { isPlatformHost } from "../domains/records";
import { stripeFetch } from "../http/outbound";
import { missingEvents, requiredEventsFor, type WebhookRail } from "./webhook-events";

/**
 * What Stripe is set up to send, read back from Stripe. Used by `pnpm stripe:webhooks`
 * and by the daily connection check (D158).
 */

const API = "https://api.stripe.com/v1";
/**
 * The version this codebase *sends* with — mirrors the pin in
 * `lib/billing/stripe-billing.ts`, `fee-invoice.ts` and
 * `commerce/membership-billing.ts`, which carries the reasoning.
 */
export const API_VERSION = "2026-07-29.dahlia";

export type EndpointRow = {
  id: string;
  url: string;
  status: string;
  enabled_events: string[];
  application: string | null;
  api_version: string | null;
  /**
   * Not returned by this endpoint at all in practice — checked against both
   * live endpoints, where the key is simply absent. Kept because Stripe
   * documents it on create, and an account that does return it should be
   * believed over any inference.
   */
  connect?: boolean;
  livemode: boolean;
  description: string | null;
};

export async function listEndpoints(
  secret: string,
): Promise<{ ok: true; data: EndpointRow[] } | { ok: false; message: string }> {
  let res: Response;
  try {
    res = await stripeFetch(`${API}/webhook_endpoints?limit=100`, {
      headers: { authorization: `Bearer ${secret}`, "Stripe-Version": API_VERSION },
    });
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "network error" };
  }
  const json = (await res.json().catch(() => ({}))) as {
    data?: EndpointRow[];
    error?: { message?: string };
  };
  if (!res.ok) return { ok: false, message: json.error?.message ?? `HTTP ${res.status}` };
  return { ok: true, data: json.data ?? [] };
}

/**
 * Which rail an endpoint serves.
 *
 * `connect` is authoritative when Stripe returns it. Otherwise `application` is
 * the tell. One with neither that takes every event is reported as `unknown`
 * rather than guessed at — a wrong guess here would report the wrong set of
 * events as missing, which is worse than saying so.
 */
export function railOf(e: EndpointRow): WebhookRail | "unknown" {
  if (typeof e.connect === "boolean") return e.connect ? "connect" : "platform";

  /**
   * **`application` is the discriminator.** An endpoint listening to connected
   * accounts is owned by the Connect application and carries its `ca_…` id; a
   * plain account endpoint has null.
   */
  if (e.application) return "connect";

  /**
   * Fallback, and the reason the first version of this got it wrong: an
   * endpoint's events are *not* a reliable tell. Only `account.*` is
   * Connect-exclusive. `customer.subscription.*` and `invoice.*` occur on both
   * rails — a merchant's connected account raises them for shopper memberships
   * (§18.9) exactly as Markii's platform account does for merchant plans — so
   * treating them as platform-exclusive reported the real Connect endpoint as
   * `unknown` and then announced that no Connect endpoint existed at all. A
   * verifier that cries wolf is worse than none.
   */
  const events = new Set(e.enabled_events);
  if (events.has("account.updated") || events.has("account.application.deauthorized")) {
    return "connect";
  }
  if (events.has("*")) return "unknown";
  return "platform";
}

/** Whether an endpoint sends to this deployment's own receiver. */
function isOurs(e: EndpointRow): boolean {
  try {
    const url = new URL(e.url);
    return url.pathname === "/api/webhooks/stripe" && isPlatformHost(url.hostname);
  } catch {
    return false;
  }
}

const WHOSE: Record<WebhookRail, string> = { connect: "merchants' accounts", platform: "Markii's own account" };

/** What Stripe has stopped sending here, one line each, for the daily problem email. Empty when all is well. */
export function endpointProblems(endpoints: EndpointRow[]): string[] {
  const out: string[] = [];
  for (const rail of ["connect", "platform"] as const) {
    const on = endpoints.filter((e) => isOurs(e) && (railOf(e) === rail || (rail === "platform" && railOf(e) === "unknown")));
    const enabled = on.filter((e) => e.status === "enabled");
    if (enabled.length === 0) {
      out.push(
        on.length > 0
          ? `Stripe has switched off the webhook for ${WHOSE[rail]} (${on.map((e) => e.id).join(", ")}). Markii is told nothing about them until it is switched on again.`
          : `Stripe has no webhook to Markii for ${WHOSE[rail]}. ${requiredEventsFor(rail).length} kinds of event have nowhere to arrive.`,
      );
      continue;
    }
    for (const m of missingEvents(rail, enabled.flatMap((e) => e.enabled_events))) {
      out.push(`Stripe is not sending ${m.type} from ${WHOSE[rail]}. ${m.reason.replaceAll("**", "")}`);
    }
  }
  return out;
}
