import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { sanitizePublicCopy, sanitizePublicValue } from "@/lib/api/public-copy";
import { asSaveConflict, brokenUniqueRule } from "@/lib/db/conflict";
import { endOfDay, isTimeZone, startOfDay } from "@/lib/time-zone";
import { shopperErrorText, type ErrorVars, type ShopperErrorId, type ShopperWording } from "@/lib/i18n/errors";

export class ApiError extends Error {
  constructor(
    public code:
      | "VALIDATION_ERROR"
      | "UNAUTHORIZED"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "CONFLICT"
      | "IMPORT_FAILED"
      /**
       * A capability this deployment has not been given the credentials for.
       * Already the code every unbacked surface returns by hand
       * (`lib/payments/`, `app/api/billing/`, `lib/email/`); listing it here is
       * what lets an **action** refuse the same way, since an action can only
       * signal by throwing.
       */
      | "CONFIGURATION_REQUIRED"
      /** A third party answered, and the answer was no. Distinct from our own misconfiguration. */
      | "UPSTREAM_ERROR"
      /** Part of a paid add-on this account does not have (D166). 403: the fix is on the Billing page. `details.addOn` names it. */
      | "ADD_ON_REQUIRED"
      /**
       * Authenticated, but the second factor is missing or stale (D40). **Not**
       * `UNAUTHORIZED`: the caller is who they say they are, and telling them to
       * sign in again would send them round a loop that cannot fix it. The
       * `details.gate` says whether to enrol, challenge, or step up.
       */
      | "MFA_REQUIRED"
      /**
       * The free month ended and nothing was bought, so the account is out of
       * standing (`lib/billing/standing.ts`).
       *
       * **Not `FORBIDDEN`, and paired with 402.** The caller's permissions are
       * correct and a second factor would change nothing — what is missing is a
       * payment. Sending `FORBIDDEN` would put the dashboard's step-up modal in
       * front of a merchant who needs a subscribe button, and would tell an agent
       * it lacks authority when it lacks a plan.
       */
      | "TRIAL_ENDED"
      /**
       * A renewal payment has been failing long enough that the dunning ladder
       * (D10) holds this. Also 402, also not `FORBIDDEN` — but its own code,
       * because the fix is "update the card", not "choose a plan", and a screen
       * reacting to `TRIAL_ENDED` would offer the wrong door.
       */
      | "PAYMENT_PAST_DUE"
      /**
       * A `high` risk-tier action was invoked by a non-human actor (§22 rule 3).
       *
       * **Not `FORBIDDEN`, though it shares the 403.** The caller's permissions
       * are not the problem — a token minted from an `administrator` seat holds
       * every one of them. What is missing is a *person*, and no amount of
       * re-authenticating as the same token supplies one. An agent reading
       * `FORBIDDEN` would reasonably retry with a broader credential, which is
       * exactly the wrong lesson; this code tells it to dry-run and hand the
       * diff to a human instead.
       */
      | "HUMAN_APPROVAL_REQUIRED"
      /**
       * The caller's access is limited to some stores and this change applies
       * to the whole organization — billing, payout rails, integrations,
       * sending domains, the org profile, a new store (D52). 403, its own code:
       * the role is fine, the reach is not, so a screen should say "ask someone
       * with access to all stores" rather than show a permissions error.
       */
      | "STORE_SCOPED"
      /**
       * A grant — token, invitation, role or store change — wider than the
       * caller's own, or managing a member or token whose stores reach past the
       * caller's (D52). `details.reason` is `"role"` or `"stores"`.
       */
      | "BEYOND_YOUR_ACCESS"
      /**
       * The org is held by Markii itself (G12) — a platform operator's
       * decision, never a billing state. 403 with its own code: there is
       * nothing to pay (so not 402) and nothing to ask an admin for (so not
       * `FORBIDDEN`). The fix is a conversation with support.
       */
      | "ACCOUNT_SUSPENDED"
      /**
       * The owner closed the account (D70). 403, and its own code: the owner
       * can reopen it until `details.eraseAt`, and nobody else can help.
       */
      | "ACCOUNT_CLOSED"
      /**
       * Too many attempts in the window (G12). Paired with 429 and a
       * `Retry-After`. Not `FORBIDDEN`: the caller may be perfectly entitled
       * and simply needs to wait, and a form that reads this as "wrong
       * password" would tell someone to keep retyping the thing that was right.
       */
      | "RATE_LIMITED"
      /**
       * An allowance would be exceeded — the G5 storage allowance, or the
       * merchant agents' monthly beta allowance (D47). `details.quota` says
       * which. Paired with 409, not 402: nothing is owed, and a screen reacting
       * to 402 offers a subscribe button to a merchant who may already be on
       * the largest plan. The fix is in `details`.
       */
      | "QUOTA_EXCEEDED"
      /**
       * The brand agent is editing this site's draft right now (D51), and only
       * one writer holds the pen at a time. Paired with 409. **Not
       * `CONFLICT`**, because the fix is specific and the editor offers it:
       * stop the agent, then edit.
       */
      | "AGENT_EDITING"
      | "INTERNAL",
    public status: number,
    message: string,
    public details?: unknown,
    /**
     * Headers the refusal must carry — `Retry-After` and the `RateLimit-*`
     * set. On the error rather than the response because refusals are thrown
     * from inside helpers that never see the response being built.
     */
    public headers?: Record<string, string>,
  ) {
    super(message);
  }

  /**
   * Which shopper-facing sentence this is (D55), so a storefront route can say
   * it in the shopper's language. Set only by the `shopper*` helpers below;
   * `message` stays the English, which is what every other caller receives.
   */
  wording?: ShopperWording;
}

export const notFound = (what: string) => new ApiError("NOT_FOUND", 404, `${what} not found`);
export const conflict = (message: string, details?: unknown) => new ApiError("CONFLICT", 409, message, details);
export const badRequest = (message: string, details?: unknown) =>
  new ApiError("VALIDATION_ERROR", 400, message, details);
export const unauthorized = (message = "Authentication required") =>
  new ApiError("UNAUTHORIZED", 401, message);
export const forbidden = (message: string) => new ApiError("FORBIDDEN", 403, message);

/**
 * A refusal a shopper reads (D55): the English of `lib/i18n/errors.ts` as the
 * message, plus the id that lets `handler` re-word it on a storefront route.
 * Code, status and details are the same in every language.
 */
export function shopperError(
  code: ApiError["code"],
  status: number,
  id: ShopperErrorId,
  vars: ErrorVars = {},
  details?: unknown,
): ApiError {
  const error = new ApiError(code, status, shopperErrorText(id, vars), details);
  error.wording = { id, vars };
  return error;
}

/** Tag an existing refusal with its shopper wording — for one built elsewhere, like `rateLimited`. */
export function worded(error: ApiError, id: ShopperErrorId, vars: ErrorVars = {}): ApiError {
  error.wording = { id, vars };
  return error;
}

export const shopperConflict = (id: ShopperErrorId, vars?: ErrorVars, details?: unknown) =>
  shopperError("CONFLICT", 409, id, vars, details);
export const shopperBadRequest = (id: ShopperErrorId, vars?: ErrorVars, details?: unknown) =>
  shopperError("VALIDATION_ERROR", 400, id, vars, details);
export const shopperNotFound = (id: ShopperErrorId) => shopperError("NOT_FOUND", 404, id);
export const shopperUnauthorized = (id: ShopperErrorId) => shopperError("UNAUTHORIZED", 401, id);

/**
 * Next signals control flow by throwing: `DYNAMIC_SERVER_USAGE` when a render
 * touches `cookies()`, `NEXT_REDIRECT` for `redirect()`, `NEXT_NOT_FOUND` for
 * `notFound()`. These are not failures and must reach the framework.
 *
 * `handler` wraps every route, and server components call those handlers
 * **in-process** (`lib/api/server.ts`), so a framework throw lands in our
 * `catch` rather than Next's. Swallowing it logged a stack and returned a 500
 * that the page then rendered as "unavailable" — the deploy-log noise from the
 * dashboard's static pass came through exactly this path.
 */
function isFrameworkSignal(e: unknown): boolean {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return (
    typeof digest === "string" &&
    (digest === "DYNAMIC_SERVER_USAGE" || digest.startsWith("NEXT_"))
  );
}

export function errorResponse(e: unknown, opts: { message?: string } = {}): NextResponse {
  if (isFrameworkSignal(e)) throw e;
  if (e instanceof ZodError) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: opts.message ?? "Invalid input", details: e.issues } },
      { status: 400 },
    );
  }
  if (e instanceof ApiError) {
    const message =
      sanitizePublicCopy(e.message) ||
      (e.code === "CONFIGURATION_REQUIRED"
        ? "This feature needs additional platform configuration."
        : "Request failed");
    return NextResponse.json(
      {
        error: {
          code: e.code,
          message,
          ...(e.details !== undefined ? { details: sanitizePublicValue(e.details) } : {}),
        },
      },
      { status: e.status, headers: e.headers },
    );
  }
  console.error(e);
  // Never echo raw exception text — stacks and driver errors are for logs only.
  return NextResponse.json(
    { error: { code: "INTERNAL", message: opts.message ?? "Something went wrong." } },
    { status: 500 },
  );
}

type RouteCtx = { params: Promise<Record<string, string>> };

/**
 * A request body as JSON, or a `400`. `JSON.parse` throws a plain `SyntaxError`,
 * which was answered as Markii's own failure (`500`) and would now be reported as
 * one, however often a bot sent it (D151). `any`, like `JSON.parse`: a schema reads it next.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseJson(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    throw notJson();
  }
}

const notJson = () => shopperBadRequest("invalidInput", {}, { reason: "The request body is not valid JSON." });

/** The same for a route that calls `req.json()`. */
export function refuseBadJson(req: Request): void {
  const read = req.json.bind(req);
  Object.defineProperty(req, "json", {
    configurable: true,
    value: async () => {
      try {
        return await read();
      } catch (e) {
        throw e instanceof SyntaxError ? notJson() : e;
      }
    },
  });
}

/**
 * Tells Markii about an error nobody planned for (D151, `lib/server-errors`). A
 * refusal is not one, and is passed over.
 */
export async function noteUnexpected(e: unknown, req: Request, ctx: RouteCtx): Promise<void> {
  if (e instanceof ApiError || e instanceof ZodError || isFrameworkSignal(e)) return;
  const { noteAfterAnswer } = await import("@/lib/server-errors");
  await noteAfterAnswer(e, { method: req.method, path: new URL(req.url).pathname, params: await ctx.params });
}

/** Wraps a route handler with uniform error handling. */
export function handler(fn: (req: Request, ctx: RouteCtx) => Promise<Response>) {
  return async (req: Request, ctx: RouteCtx): Promise<Response> => {
    try {
      refuseBadJson(req);
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.wording) await reword(e, req, ctx);
        return errorResponse(e);
      }
      if (isFrameworkSignal(e)) throw e;
      if (brokenUniqueRule(e) !== null && !(await ctx.params)?.site) return errorResponse(asSaveConflict(e));
      // zod's refusal and an unexpected failure have no wording of their own;
      // on a storefront they get Markii's sentence in the shopper's language.
      // zod's `details` stay as they are — machine-readable, never translated.
      const id = e instanceof ZodError ? "invalidInput" : "somethingWentWrong";
      await noteUnexpected(e, req, ctx);
      return errorResponse(e, { message: (await storefrontText(id, req, ctx)) ?? undefined });
    }
  };
}

/**
 * Say a shopper refusal in the storefront's language (D55) — only on a
 * storefront route, which is the only kind with a `site` param. Loaded lazily
 * because it reads the database, and only an error carrying `wording` pays for
 * it. A failure here leaves the English standing: the wording is a courtesy,
 * the refusal is the answer.
 */
async function storefrontText(id: ShopperErrorId, req: Request, ctx: RouteCtx): Promise<string | null> {
  try {
    const { storefrontErrorLanguage } = await import("@/lib/i18n/error-language");
    const lang = await storefrontErrorLanguage(req, ctx);
    return lang ? shopperErrorText(id, {}, lang) : null;
  } catch {
    return null;
  }
}

async function reword(e: ApiError, req: Request, ctx: RouteCtx): Promise<void> {
  try {
    const { storefrontErrorLanguage } = await import("@/lib/i18n/error-language");
    const lang = await storefrontErrorLanguage(req, ctx);
    if (lang && e.wording) e.message = shopperErrorText(e.wording.id, e.wording.vars, lang);
  } catch (err) {
    console.error("[i18n] could not word a storefront refusal", err);
  }
}

export function pagination(sp: URLSearchParams) {
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(sp.get("limit") ?? "20", 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

/**
 * A `true`/`false` filter, absent when not supplied.
 *
 * **An unrecognised value is a 400, for the same reason `enumParam` refuses
 * one.** This used to read `v === "true"`, so anything that was not exactly
 * `true` — `1`, `yes`, a typo, or an empty `?ok=` — silently became `false`.
 * That is worse than ignoring the filter: `?enabled=yes` returned the list of
 * *disabled* products, which looks like a real answer and is the opposite of
 * what was asked for. A caller reading that screen has no way to tell.
 *
 * An empty value means **no filter**, matching `enumParam` and `buildQuery`,
 * which drops empty params rather than sending them.
 */
export function boolParam(sp: URLSearchParams, name: string): boolean | undefined {
  const v = sp.get(name);
  if (v == null || v === "") return undefined;
  if (v === "true") return true;
  if (v === "false") return false;
  throw badRequest(`invalid ${name}: expected true or false`);
}

export function intParam(sp: URLSearchParams, name: string): number | undefined {
  const v = sp.get(name);
  if (v == null || v === "") return undefined;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * A filter whose value must be one of a fixed set.
 *
 * An unrecognised value is a **400, never a silent no-op**: dropping it would
 * answer `?status=refunded` (a status that does not exist on that column) with
 * the unfiltered list, and a merchant reading a screen has no way to tell an
 * empty filter from one that matched everything.
 */
export function enumParam<T extends string>(
  sp: URLSearchParams,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const v = sp.get(name);
  if (v == null || v === "") return undefined;
  if (!(allowed as readonly string[]).includes(v)) {
    throw badRequest(`invalid ${name}: expected one of ${allowed.join(", ")}`);
  }
  return v as T;
}

/**
 * `from`/`to` filters, both inclusive. A date without a time is a whole day, in the
 * time zone `tz` names (`America/New_York`), or in UTC without one.
 */
export function dateRange(sp: URLSearchParams): { from?: Date; to?: Date } {
  const tz = sp.get("tz") || "UTC";
  if (!isTimeZone(tz)) throw badRequest("invalid tz: expected a time zone name such as America/New_York");
  const parse = (name: string, last: boolean): Date | undefined => {
    const v = sp.get(name);
    if (!v) return undefined;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return d;
    const day = d.toISOString().slice(0, 10);
    return last ? endOfDay(day, tz) : startOfDay(day, tz);
  };
  return { from: parse("from", false), to: parse("to", true) };
}

export { slugify } from "./slug";

export function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000);
}

// ---------- URLs ----------

/** Base URL of the platform itself, without any tenant subdomain. */
export function appUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  // Vercel sets these automatically; prefer the stable production host
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (vercel) return `https://${vercel.replace(/\/$/, "")}`;
  return "http://localhost:3000";
}

/**
 * Public base URL for a tenant storefront.
 *
 * Two hosts get the path form instead of a subdomain, both because the
 * subdomain URL would not load:
 *
 * - **`*.vercel.app`** — Vercel's certificate is a single-level wildcard, so it
 *   does not cover `{slug}.{project}.vercel.app`; those hosts fail the TLS
 *   handshake outright (ERR_CONNECTION_CLOSED).
 * - **`localhost`** — nothing serves TLS on port 443 in development, so
 *   `https://{slug}.localhost` is refused. This is not only a developer
 *   annoyance: §18.8 puts this URL in a *download link handed to a buyer*, and
 *   an unreachable one means the goods never arrive.
 *
 * This returns an absolute URL in every case, which is what callers embedding it
 * in a receipt or an email need.
 */
export function tenantBaseUrl(slug: string): string {
  const root = process.env.ROOT_DOMAIN?.replace(/^\.|\/$/g, "");
  const subdomainWorks =
    root && !root.endsWith(".vercel.app") && root !== "localhost" && !root.startsWith("localhost:");
  if (subdomainWorks) return `https://${slug}.${root}`;
  return `${appUrl()}/_sites/${slug}`;
}
