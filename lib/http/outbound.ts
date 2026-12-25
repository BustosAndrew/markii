/**
 * Calls to services Markii does not run, each with a time limit.
 *
 * `fetch` waits for minutes on a service that accepts a connection and then says
 * nothing. Many of these calls run inside a database transaction and the pool is
 * small, so a few of them stuck at once stopped every store's checkout.
 *
 * **No answer is not a refusal.** A request that timed out may already have been
 * carried out, so a caller that moves money or creates something has to say so and
 * make its retry safe, normally with an idempotency key that does not change.
 */

/** Long enough that giving up on a write Stripe is still carrying out stays rare. */
export const WRITE_TIMEOUT_MS = 30_000;
/** Nothing is lost by giving up on a read, and somebody is usually waiting for it. */
export const READ_TIMEOUT_MS = 10_000;

/** The service did not answer, or its answer was cut off. What it did is unknown. */
export class NoAnswerError extends Error {
  constructor(service: string, cause: unknown) {
    super(`${service} did not answer.`, { cause });
    this.name = "NoAnswerError";
  }
}

const NO_BODY = new Set([204, 205, 304]);

/**
 * `fetch` with a limit that covers the **whole** answer, body included.
 *
 * The body is read here because callers read it with `.json().catch(() => ({}))`.
 * A limit that ran out half way through one would reach them as a success with
 * nothing in it.
 */
export async function fetchWithin(
  service: string,
  url: string,
  init: RequestInit = {},
  timeoutMs = !init.method || init.method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS,
): Promise<Response> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.arrayBuffer();
    return new Response(NO_BODY.has(res.status) ? null : body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  } catch (e) {
    const cause = e instanceof Error ? (e.cause ?? e) : e;
    // The path alone: a query string can name a customer.
    console.error(`[outbound] ${service} ${init.method ?? "GET"} ${new URL(url).pathname}`, cause);
    throw new NoAnswerError(service, e);
  }
}

export function stripeFetch(url: string, init?: RequestInit, timeoutMs?: number): Promise<Response> {
  return fetchWithin("Stripe", url, init, timeoutMs);
}
