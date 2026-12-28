/**
 * Reports whether Stripe is still configured to send the events Markii depends
 * on (§17, §18, `lib/payments/webhook-events.ts`).
 *
 * Run: `pnpm stripe:webhooks`
 *
 * **Why this exists.** The receiving half is well covered — signatures are
 * verified, events are claimed by id, every handler is tested. The *sending*
 * half is configuration in someone's Stripe dashboard, and nothing in this
 * codebase can see it. Unsubscribing an event there produces no error, no log
 * line and no failing test: the capability just stops. `invoice.created` on the
 * Connect endpoint is the sharp case — without it the pre-charge stop for a
 * halted store never fires (D45) and a lapsed merchant's members keep being
 * charged, caught only by the weaker `invoice.paid` refusal after the money has
 * moved.
 *
 * It is the same shape as `pnpm stripe:prices`: derive what is expected from one
 * module the app also reads, ask Stripe what is actually there, report the
 * difference, and change nothing.
 *
 * **Read-only, always.** It creates and edits nothing, so it is safe to run
 * against a live key — and it *should* be, because live is the configuration
 * that bills real merchants. Run it with the live key after any dashboard edit.
 *
 * The daily connection check (D158) asks the same question by itself.
 *
 * **How the rail is decided.** Stripe returns no `connect` field on this
 * endpoint, so the tell is `application`: an endpoint listening to connected
 * accounts carries the platform's Connect application id (`ca_…`), and a
 * plain account endpoint has `application: null`. Verified against both live
 * endpoints. When that is somehow absent, the `account.*` events are the
 * fallback — they only ever concern connected accounts — and anything still
 * ambiguous is reported as `unknown` rather than guessed at.
 */
import { API_VERSION, listEndpoints, railOf, type EndpointRow } from "../lib/payments/webhook-endpoints";
import { missingEvents, REQUIRED_CONNECT_EVENTS, REQUIRED_PLATFORM_EVENTS } from "../lib/payments/webhook-events";

function report(e: EndpointRow): { problems: number; lines: string[] } {
  const rail = railOf(e);
  const lines: string[] = [
    "",
    `  ${e.url}`,
    `    id=${e.id}  status=${e.status}  rail=${rail}${e.connect === undefined ? " (inferred)" : ""}`,
    `    api_version=${e.api_version ?? "account default"}  events=${e.enabled_events.length}`,
  ];
  let problems = 0;

  /**
   * A disabled endpoint receives nothing. Stripe disables one automatically
   * after enough consecutive failures, so this is a real state to find rather
   * than a hypothetical — and it is silent from the application's side, which
   * simply stops seeing events.
   */
  if (e.status !== "enabled") {
    problems++;
    lines.push(`    ✖ DISABLED — Stripe is sending nothing to this endpoint.`);
  }

  /**
   * **The endpoint decides the shape of what arrives, and it is set separately
   * from the version this code sends with.** Stripe renders an event body in
   * the endpoint's own `api_version`, so a handler written against the pinned
   * version can be parsing a different shape entirely — the exact hazard the
   * pin exists to prevent on the outbound side, arriving inbound. It is
   * reported rather than failed: a version difference is not proof of breakage,
   * most fields do not move, and calling it an error would train someone to
   * ignore the output. Read Stripe's changelog for the fields the handlers
   * actually touch before assuming it is fine.
   */
  if (e.api_version && e.api_version !== API_VERSION) {
    lines.push(
      `    ! renders events as ${e.api_version}, but this codebase pins ${API_VERSION}.`,
    );
    lines.push(
      "        Handlers parse whatever this endpoint sends, not the pinned shape.",
    );
  }

  if (rail === "unknown") {
    lines.push(
      "    ? Rail could not be determined from the API. Check it in the dashboard " +
        "(Developers → Webhooks → this endpoint) before trusting anything below.",
    );
    return { problems, lines };
  }

  const missing = missingEvents(rail, e.enabled_events);
  if (missing.length === 0) {
    lines.push(`    · every required ${rail} event is subscribed.`);
    return { problems, lines };
  }

  problems += missing.length;
  lines.push(`    ✖ ${missing.length} required ${rail} event(s) NOT subscribed:`);
  for (const m of missing) {
    lines.push(`        ${m.type}`);
    lines.push(`          → ${m.reason}`);
  }
  return { problems, lines };
}

async function main() {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    console.error(
      "\n✖ STRIPE_SECRET_KEY is not set.\n" +
        "  Add it to .env.local, or run with the live key to check the configuration that\n" +
        "  actually bills merchants:  STRIPE_SECRET_KEY=sk_live_… pnpm stripe:webhooks\n",
    );
    process.exitCode = 1;
    return;
  }

  const live = secret.startsWith("sk_live_");
  console.log(`\nStripe webhook endpoints — ${live ? "LIVE" : "test"} mode\n`);

  const result = await listEndpoints(secret);
  if (!result.ok) {
    console.error(`✖ Could not list endpoints: ${result.message}\n`);
    process.exitCode = 1;
    return;
  }

  if (result.data.length === 0) {
    /**
     * Not automatically a fault in test mode: `stripe listen` registers an
     * ephemeral endpoint that never appears in this list, which is the normal
     * local setup. In live mode it means nothing is configured at all.
     */
    console.log(
      live
        ? "✖ No webhook endpoints exist. Nothing Markii depends on is being delivered:\n" +
            "  subscriptions never mirror, card orders never complete, memberships never renew.\n"
        : "  No registered endpoints in test mode.\n" +
            "  That is expected if you drive local development with `stripe listen`, which\n" +
            "  registers an ephemeral endpoint this API does not list. Re-run with the live\n" +
            "  key to check the configuration that bills merchants.\n",
    );
    if (live) process.exitCode = 1;
    return;
  }

  let problems = 0;
  const rails = new Set<string>();
  for (const endpoint of result.data) {
    const out = report(endpoint);
    problems += out.problems;
    rails.add(railOf(endpoint));
    console.log(out.lines.join("\n"));
  }

  /**
   * Both rails need an endpoint and they are separate ones (`docs/BACKEND.md`):
   * an endpoint with "Listen to events on Connected accounts" checked, and one
   * without. Having only one is a whole rail receiving nothing, which is worth
   * saying explicitly rather than leaving to be noticed from the list above.
   */
  for (const rail of ["connect", "platform"] as const) {
    if (!rails.has(rail)) {
      problems++;
      const required = rail === "connect" ? REQUIRED_CONNECT_EVENTS : REQUIRED_PLATFORM_EVENTS;
      console.log(
        `\n  ✖ No ${rail} endpoint found. ${required.length} required event(s) have nowhere to ` +
          `arrive.\n    ${rail === "connect" ? "Create one with \"Listen to events on Connected accounts\" checked, and set STRIPE_CONNECT_WEBHOOK_SECRET to its secret." : "Create one without the Connect option, and set STRIPE_WEBHOOK_SECRET to its secret."}`,
      );
    }
  }

  if (problems > 0) {
    console.error(
      `\n✖ ${problems} problem(s). Each one is a capability that fails silently — no error, ` +
        `no log line.\n`,
    );
    process.exitCode = 1;
    return;
  }

  console.log("\n✔ Every event Markii depends on is subscribed on both rails.\n");
}

/**
 * **`process.exitCode`, never `process.exit()`.**
 *
 * Node 25 on Windows aborts with a libuv assertion when the process is exited
 * while `fetch`'s handles are still closing, and the shell then sees a garbage
 * status — fatal for a script whose entire output is a pass/fail signal, and
 * worst in CI where nobody reads the text above it. Setting the code and
 * returning lets the event loop drain and exits with the right status.
 */
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
