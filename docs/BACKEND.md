# Backend — Start Here

**You own `/api/*`, the database, auth, billing, payments, and email.** The frontend owns every
screen and calls only what `docs/API.md` marks ✅ LIVE. This document is the entry point: what
exists, what to build, in what order, and the traps that will otherwise cost weeks.

## Read in this order

1. **This file** — scope and build order
2. `CLAUDE.md` — working rules (binding)
3. `docs/API.md` — the contract you are implementing. **You own keeping it accurate**
4. `docs/DECISIONS.md` — every settled decision with reasoning. Check before re-arguing anything
5. `docs/PRICING.md` §4 — the threshold fee engine, before touching billing

---

## What already exists

Real and working (`docs/API.md` §1–8): Drizzle schema in `lib/db/`, every route under `app/api/*`,
the storefront renderer in `app/%5Fsites/[site]/`, host routing in `proxy.ts`, x402 checkout,
the Shopify/Woo/CSV importer, generators for `llms.txt` / `agent.md` / JSON-LD, and a seed script.

```
lib/db/          schema.ts · index.ts
lib/             queries.ts · validation.ts · api.ts · importer.ts · x402.ts
                 generators.ts · storefront.ts · integrations.ts · agents.ts
app/api/         sites · products · categories · import · analytics · finances
                 orders · integrations · uploads · preview · template · overview
```

**Both structural gaps are now closed.** Auth and tenancy landed in Phase A (`lib/auth/`,
`lib/tenancy.ts`, the action registry in `lib/actions/`). The cart and checkout layer landed in
§18.4 — `lib/commerce/{cart,pricing,reservations,orders}.ts` plus the storefront routes — so the
human path and the x402 agent path now share one order pipeline and one metering event.

Commerce core is now complete end to end: `lib/commerce/{cart,pricing,discounts,shipping,tax,
reservations,allocation,refunds,orders}.ts`. A physical-goods store checks out once its merchant has
configured a shipping zone and rate; an unconfigured one is refused rather than quoted a zero
shipping cost it would silently absorb.

**§18.7 order operations landed.** Orders are itemised (`order_lines`, frozen from the checkout
session's `lineSnapshot`), and `orders.refund` / `cancel` / `fulfill` / `addNote` /
`resendConfirmation` are registry actions. Refunds are partial or full, restock to the location the
stock left from, and meter **net sales** — see below. Fulfillment is manual and explicitly
unverified; Markii does no fulfillment logistics.

**The merchant-facing reads are §13** and are now live: `GET /api/orders` (filtered, paginated,
totals **grouped by currency and never summed across it**) and `GET /api/orders/export`. Both build
their `where` from **`orderListFilters` in `lib/queries.ts`** — a shared builder rather than two
copies, because an export that filtered differently from the screen it was launched from is the copy
that reaches an accountant. It also refuses §13's speculative filters (`channelId`, `environment`,
`exception`, `paymentRail`, `paymentStatus`) **by name**: those have no columns, and an ignored
filter returns everything, which reads as a match.

**§18.8 digital delivery landed** — the D5 beachhead, and with it file storage
(`lib/storage/`, on Vercel Blob since D62). A paid order issues `download_grants` inside the completion
transaction; `POST /_sites/:site/api/download/:token` authorises, meters, and **303s to a five-minute signed
URL** rather than serving bytes, because G5 forbids proxying. Licence keys come from a
merchant-supplied pool — Markii never generates one — and a refund revokes the downloads and
takes back a key per unit, off sale (D97). Storage and egress are metered against G5's quotas and reported as
`advisoryOnly`, since those numbers are not signed off and blocking a merchant's customers on an
unagreed figure is worse than not gating yet.

**The card rail is now built** (Stripe Connect, direct charges, on the merchant's own account or one Markii opens — D56), and with it
**processor-executed refunds**: `orders.refund` with `method: "processor"` creates the refund on the
merchant's own account out of their own balance. `method: "manual"` still records a refund the
merchant issued themselves and is the only option on x402, whose settlement is irreversible.

**Markii's own subscription billing is built too** (plan changes, invoices, payment methods — this
paragraph said "all `503`" until 2026-09-13, long after §17 went live). **Content membership
gating followed on 2026-11-26** (posts and pages, §18.9). **Stripe Tax landed 2026-08-17** — every call carries `Stripe-Account`, because the merchant
is the seller of record and their registrations decide what is owed (§18.6).

**The two file stores are made in Vercel, not here** (D62). `.env.example` has the steps. Run
`pnpm storage:check` once they are connected: it tries both for real, and fails loudly if the private one
ever answers without a signature, which would make every download limit in §18.8 decoration.
`pnpm blob:local` stands in for both when there are none, which is what CI uses.

**The metering rule refunds are built on:** the `UsageRecord` meters **net sales**
(`subtotal − discounts`), never the order total, because `docs/PRICING.md` §4.1 excludes tax and
shipping. Metering the total would bill a merchant against tax they collected for a government and
postage they passed through — worst for whoever ships the most. A refund is its own record with a
negative amount, computed the same way, keyed `refund:{refundId}` and stamped with the environment
**read from the sale** rather than re-derived.

---

## Scope for launch

Launch is a subset (`docs/DECISIONS.md` §G10 — two people, ~4–6 months):

**In:** Supabase migration · **A** auth, orgs, staff, roles · **B** plans, billing, metering,
threshold fees · **C** variants, inventory, collections, customers, cart, human checkout, discounts,
tax, shipping rates, orders, refunds, **digital delivery** · rule-based readiness computation ·
email plumbing (SES + Resend).

**Out — do not build:** what is left of Chargeback Assist (deadline reminders, win rates; the list and the reply are built, D165), native email campaigns,
fulfillment logistics, POS. (The **site builder** left this list on 2026-10-31, D51, and **Channels, the Test
Lab and sales analytics** on 2026-12-28, D159.) (**Agent Ops chat** left this list on 2026-10-15 — D47 builds it now as
free-beta merchant agents, `docs/API.md` §27.) (The **MCP server** was on this list and was built anyway, on
2026-09-07 — `docs/API.md` §22. It adds a surface over the registry, not a capability, which is
why it was cheap enough to pull forward. Listed here as out until 2026-10-08.)

---

## Build order

### 0. Supabase migration — do this first

Before anything else, while there is no production data. Schema is unchanged (both are Postgres);
this is a driver and services swap. Full task list in `docs/DECISIONS.md` §"Data architecture".

> **Progress (2026-07-30) — the code half is done; the provisioning half is not.**
>
> ✅ Driver swapped to `postgres.js` / `drizzle-orm/postgres-js` (`lib/db/index.ts`), with
> `prepare: false` — mandatory on the transaction pooler — and a per-process pool.
> ✅ `DATABASE_URL` (6543) vs `DIRECT_URL` (5432) split, with `drizzle.config.ts` refusing to
> migrate over the pooler.
> ✅ Migrations moved to `drizzle-kit generate`: `0000_init` (baseline, **includes `sites.themeId`**,
> so a fresh database no longer needs the outstanding D29 `db:push`) and `0001_action_invocations`.
> Both end with hand-authored **RLS deny-by-default**. `pnpm db:generate` / `db:migrate` added.
> ✅ Proxy custom-domain lookup cached in `lib/domains/`, with negative caching and invalidation
> on site create/update/delete — no more database query per storefront request.
> ✅ **Only a verified domain resolves** (2026-08-14, migration 0031). Ownership is a DNS TXT nonce;
> `customDomain` is refused by name on the site routes and moves through `domains.*`. Note the
> import boundary: `lib/domains/index.ts` is in the **proxy bundle** and must never import
> `node:dns` — the lookups live in `lib/domains/verification.ts`. Verification is a **pull**:
> nothing re-reads DNS on a schedule, so the merchant's "check" is what advances a claim, and there is no
> sweep that could un-verify a live storefront on a resolver blip.
> ✅ Seed script closes its connection; `.env.example` rewritten to match what the code reads.
>
> ✅ **Task 8 was done on Supabase Storage and moved to Vercel Blob on 2026-12-24** (D62,
> `lib/storage/`): a public store for images and a private one for files merchants sell.
>
> ✅ **The three credential leftovers, checked 2026-10-08.** *Seed data* is on the hosted project
> (`markii-demo` and its three stores, created 2026-08-01). *SMTP* is superseded: the Send Email
> Hook is on (owner, 2026-10-08) and Supabase sends no auth mail itself while it is, so there is no
> SMTP fallback either — a hook that cannot verify means no auth mail at all. Production answers an
> unsigned hook request `403`, so its `SEND_EMAIL_HOOK_SECRET` is set. *Neon*: no connection string
> or import remains; `@neondatabase/serverless` is only an optional peer `drizzle-orm` pulls into
> the lockfile. Whether the Neon project itself is deleted is visible only in Neon's console.
>
> ⚠️ **Edge Config was not used.** `lib/domains/` caches in-process with a 5-minute TTL, which
> removes the per-request query but means an invalidation only clears the instance that served the
> write; other instances correct within one TTL. Moving to Edge Config needs a provisioned store —
> the module is shaped so that becomes a lookup swap, not a rewrite.

Ten tasks in brief: swap `@neondatabase/serverless` → `postgres.js` and `drizzle-orm/neon-http` →
`drizzle-orm/postgres-js` · **transaction pooler (6543) for queries, session mode (5432) for
migrations** (a pooled connection cannot run DDL) · **fix, don't port, the proxy lookup** · update
the seed script · new env vars · move to `drizzle-kit generate` + reviewed SQL · Supabase Auth ·
uploads → Supabase Storage (since moved to Vercel Blob, D62) · SMTP config · drop the Neon project.

**One schema change is already outstanding.** `sites.themeId` (D29) landed in `lib/db/schema.ts`
with the theme work, so any database provisioned before it is missing the column — and every sites
query selects all columns, so §2 fails outright until it exists. Apply it as the **last**
`db:push`, then switch to generated migrations.

**Env vars the code already reads but `.env.example` does not list:** `ROOT_DOMAIN` (both
[`proxy.ts`](../proxy.ts) and [`lib/api.ts`](../lib/api.ts) depend on it), plus the ones this phase
adds — `SUPABASE_SERVICE_ROLE_KEY` (server-only, never `NEXT_PUBLIC_*`), a session-mode
`DIRECT_URL` for migrations alongside the pooled `DATABASE_URL`, `STRIPE_WEBHOOK_SECRET`, and the
SES/Resend credentials. Update the example file in the same commit that starts reading each one.

**Fix `proxy.ts` while you are here.** [`proxy.ts:31`](../proxy.ts#L31) runs a blocking SQL query on
**every custom-domain request**, before rendering — a shopper in Singapore pays a trans-Pacific
round trip to resolve a hostname. Move host→slug resolution to Edge Config or KV, written on domain
connect/disconnect. Biggest latency win available, small change.

**Also replace hardcoded domain literals** (`lib/importer.ts`, `components/dashboard/site-card.tsx`,
`create-website-wizard.tsx`, `app/page.tsx`, `websites/[slug]/page.tsx`) with `ROOT_DOMAIN`, now
`markii.shop`.

### 1. The action primitive — earlier than the original plan said

> **Built 2026-07-30** — `lib/actions/` (`registry.ts`, `invoke.ts`, `types.ts`) plus the
> `action_invocations` audit table. Dry run is the real action in a rolled-back transaction;
> `ctx.effect()` defers anything the database cannot undo until after commit; authorization is
> injected via `setAuthorizationResolver` and **denies everything** until Phase A installs the real
> resolver. No action definitions and no `/api/actions*` routes yet — both need an actor, so they
> land with §16. Full status in `docs/API.md` §22.

`docs/BUILDER.md` puts the action registry in Phase D with the site builder. **Build the primitive
now instead.** It is roughly a day of work, and if Phase C's commerce mutations are written as plain
route handlers they all have to be refactored later — exactly the bolt-on failure the agent-native
architecture exists to prevent.

```ts
defineAction({
  id: "catalog.updateProduct",
  description: string,           // written for an agent as much as a human
  input: ZodSchema,              // single source of validation truth
  permission: "catalog.write",   // server-checked, same for every caller
  riskTier: "read" | "low" | "medium" | "high",
  undoable: boolean,
  run(input, ctx): Promise<Result>,
});
```

What waits for Phase D is only the **MCP server** and **builder-specific actions**. The registry
itself, and routing every Phase C mutation through it, starts now. Contract: `docs/API.md` §22.

> **Undo landed 2026-08-18** — `lib/actions/undo.ts`, `lib/actions/inverse.ts`, migration `0034`.
> Three things to know before extending it:
>
> - **`inverse()` is pure and synchronous, and that is load-bearing.** It may read only the audit
>   record — input, result, diff — never the database. That is what turns `undoable` from an
>   assertion into a property: an action is undoable exactly when its own record contains enough to
>   reverse it. `defineAction` now refuses `undoable: true` without an `inverse` and vice versa,
>   which caught four actions claiming a way back they did not have.
> - **Writing an inverse audits the action's diff, and that is where the bugs were.** Three diffs
>   had to be fixed before their actions could be undone at all: a `before: null` that recorded
>   nothing to restore, a reason stored under a path named `revokedAt`, and a `null` that could not
>   distinguish "created" from "extended". If an inverse is awkward to write, suspect the diff.
> - **`conflictCheck: "none"` is a decision, not an escape hatch.** Use it where the check is
>   meaningless (state lives at Stripe or AWS, or the action's dry run returns early and produces no
>   diff to compare) or actively wrong (`inventory.adjust` — an append-only ledger's inverse is
>   correct whatever happened since). Everywhere else, leave it strict: silently discarding
>   somebody's edit is worse than refusing.

### 2. Phase A — auth, orgs, tenancy

Supabase Auth, model `Organization → Stores → Staff`, users may belong to several orgs. Contract:
`docs/API.md` §16. Verify the six requirements in `docs/DECISIONS.md` §"Auth — D3" before locking —
**item 4 (isolated staff vs shopper identity domains) is the most likely to bite.**

**This is a breaking change to every existing route.** Do not rely on remembering to add a `where
orgId = …` clause to thirty files — one miss is a cross-tenant data leak.

> **Make the unscoped query impossible to write.** Put org-scoped helpers in `lib/queries.ts` that
> take `orgId` as a required argument and never export an unscoped variant. Structure beats
> discipline; a code review will not reliably catch the one route that forgot.

**You own the auth routes, not just the tenancy model.** Sessions are httpOnly cookies, never
`localStorage`, because merchant custom code runs on storefronts — and **D30 settles what that
requires**: every auth mutation runs server-side in `/api/auth/*` (`docs/API.md` §16) using
`createServerClient`. "Use the SSR package" is *not* sufficient; `@supabase/ssr` also exports
`createBrowserClient`, whose cookies are written by `document.cookie` and therefore **cannot be
`HttpOnly`**. Deliver these four so the frontend never needs a browser-side Supabase client:

1. `POST /api/auth/sign-up` · `sign-in` · `sign-out` · `reset-password` · `update-password`, plus
   `GET /api/auth/callback` for emailed codes. Set cookies with `httpOnly`, `secure`,
   `sameSite: "lax"`.
2. **Wire session refresh into [`proxy.ts`](../proxy.ts).** `lib/supabase/middleware.ts` already has
   `updateSupabaseSession`, written by the frontend and currently imported nowhere — so today
   nothing refreshes a session and nothing guards `/dashboard`. `proxy.ts` is yours; it must do host
   routing *and* session refresh without a DB round trip (see §0).
3. `GET /api/me` in the shape §16 pins — one call, the dashboard's only identity source.
4. Use the **`getAll` / `setAll`** cookie adapter. The `get`/`set`/`remove` triple that
   `lib/supabase/` currently uses is deprecated in `@supabase/ssr` ≥ 0.10 and drops chunked-cookie
   handling, which large sessions need.

Delete `lib/supabase/client.ts` as part of this. A browser client in the tree is how this decision
gets quietly reversed later.

> **Account sessions landed 2026-09-07, finishing Phase A.** `GET /api/org/sessions` and
> `DELETE /api/org/sessions/:id` (`lib/auth/sessions.ts`). Three things to know before touching it:
>
> - **It reads and deletes Supabase's `auth.sessions` directly, not a mirror.** GoTrue owns those
>   rows; a mirror would be a second source of truth for whether someone is signed in, and the copy
>   that drifted would be the one the revoke button writes to. The cost is a dependency on a schema
>   Markii does not migrate, so it is confined to that one module — **nothing in `getSession()`
>   reads these rows**, and a Supabase upgrade that moves a column breaks a settings screen rather
>   than the auth path.
> - **Scoped to the caller, and cookie-only.** Both routes call `requireSession()` rather than
>   `orgHandler`, so an API token gets a `401` (as on `/api/me`) and no `permission` is omitted —
>   this is user-scoped, not org-scoped. Listing another staff member's sessions is deliberately
>   not a capability: offboarding already works through `staff.status`, which `listMemberships`
>   filters on.
> - **The cascade is the revocation.** `auth.refresh_tokens` and `auth.mfa_amr_claims` are
>   `ON DELETE CASCADE` from `auth.sessions` (checked against the live schema, and asserted in
>   `tests/integration/org-sessions.test.ts` — a revoke that left the refresh tokens behind would
>   pass every other assertion in that file and leave the session alive). What it does **not** do is
>   invalidate an already-issued access token: those are verified by signature, so the session dies
>   at its next refresh, within the hour. That window is documented in §16 rather than closed with a
>   denylist on the hot auth path.

### 3. Phase B — billing and metering — done, including threshold-fee invoicing

> **Built.** `lib/billing/` — `fees.ts` (the marginal engine, pure), `meter.ts` (the year's and the period's net
> sales over the ledger), `close.ts` (period close into immutable `fee_assessments`, plus a
> reconciliation check), plus **`stripe-billing.ts`** (the platform-account Stripe client) and
> **`mirror.ts`** (the one derivation of Stripe state onto an org).
> Routes: `/api/billing/usage`, `plans`, `subscription`, `invoices`, `payment-method` — all real.
>
> **Markii now charges merchants for plans.** Subscriptions, plan changes with a Stripe-computed
> proration preview, cancellation at period end, payment methods, invoice history, and the
> `customer.subscription.*` / `invoice.*` webhook handlers. Mutations are actions
> (`lib/actions/definitions/billing.ts`); the REST routes documented in §17 delegate to them rather
> than mutating, so the registry stays the only mutation path (§22 rule 1).
>
> Four things worth knowing before extending it:
>
> - **This is the platform account, never `Stripe-Account`.** `lib/payments/` is the opposite
>   direction of money (D4). A subscription created with a connected-account header
>   would bill a merchant's own customers for Markii's software. There is no account parameter in
>   `stripe-billing.ts` rather than an optional one, on purpose.
> - **Stripe is called inside `run`, not through `ctx.effect`.** Effects flush after commit, which is
>   right for an email and wrong here: what Stripe returns is an *input* to the database write. The
>   window that buys — Stripe changed, transaction rolled back — is exactly why the webhook handlers
>   exist and why both paths go through `mirrorSubscription`.
> - **`resolvePrice` refuses when Stripe's amount disagrees with `lib/plans.ts`.** Nothing keeps the
>   two in step automatically, and Markii must not bill an amount it does not display.
>   `annualPerMonthMinor` is a **per-month** figure — a yearly price is twelve of them, and getting
>   that wrong undercharges by 12×.
> - **The API version is pinned** (`2026-07-29.dahlia` since 2026-09-08; was `2025-03-31.basil`).
>   It was moved to match what the webhook endpoints already send — an endpoint's explicit version
>   beats the account default, so the handlers were parsing Dahlia while every outbound call spoke
>   Basil. The jump crosses **two** breaking releases, Clover and Dahlia; every breaking change in
>   both was checked against the surfaces used here and none touches them, then the result was
>   verified against test-mode Stripe (`pnpm stripe:prices`, and `stripe-fee-invoice.test.ts` under
>   `MARKII_STRIPE_TESTS=1`, which creates a real subscription and invoice item). If you move it
>   again, check those two things in that order — the changelog is necessary and not sufficient.
>   The pin lives in five files and `lib/billing/stripe-billing.ts` carries the reasoning. `/invoices/create_preview` replaced
>   `/invoices/upcoming`, period bounds moved onto the subscription *item*, and an invoice's
>   subscription moved under `parent.subscription_details`. Inheriting the account default would make
>   a plan change work on one deployment and 404 on another.
>
> **Threshold-fee invoicing is built** (`lib/billing/fee-invoice.ts`, `billing.invoiceAssessments`).
> A closed assessment becomes a Stripe invoice **item**, which rides onto the merchant's next
> subscription invoice as a named line — one relationship, one invoice, one dunning path. Three
> things to know:
>
> - **The item/invoice distinction is load-bearing.** A pending invoice item with no subscription
>   invoice to ride on is never billed, never expires, and later attaches to whatever invoice
>   eventually appears — charging a merchant for a period they have forgotten. `assessmentBillable`
>   refuses that case rather than creating one.
> - **Idempotent on the assessment id**, because the caller writes `invoiced = true` in a
>   transaction that can roll back after Stripe has already accepted the item.
> - **Every assessment is accounted for in the result, including the ones a stopped run never
>   reached** (fixed 2026-09-07). The loop still breaks at the first Stripe failure — the next call
>   fails identically — but the remainder used to end up in neither `billed` nor `skipped` and simply
>   vanish from the answer. `unattemptedAfterStop` names them. If you add another early exit here,
>   account for the tail the same way: this module's own rule is that "a silent no-op is
>   indistinguishable from a success", and that applies to what it reports, not only to what it
>   refuses.
> - **The zero-fee settle records an audit diff** (fixed 2026-09-07). It writes `invoiced` like the
>   charged path and recorded nothing, so the org audit log showed an invocation that changed rows
>   without naming them. Any path that flips `invoiced` needs a `recordDiff`.
> - **`charging` is now per merchant, not per deployment.** It reads the org's own subscription
>   state. That is the same rule that kept it `false` when only a credential existed — report the
>   capability, never the environment.
>
> Two things worth knowing before extending the meter:
>
> - **The §4.5 nightly `t12_net_sales` rollup is built** (2026-09-08, `lib/billing/rollup.ts`,
>   `GET /api/cron/t12-rollup` at `0 2 * * *`). It was absent on the grounds that a cache nobody
>   refreshes is worse than the query it replaces; what changed is that something refreshes it and
>   **something checks it**.
>
>   Three properties make it safe to put in front of a number merchants read, and all three are
>   asserted in `tests/integration/t12-rollup.test.ts`. Every row carries `computedAt`, and
>   `readYearSales` returns null for anything older than `MAX_ROLLUP_AGE_MS` (26 hours — wider than the
>   daily interval, so a late run does not read as stale) and for a row of another year (D120). The meter falls back to the same exact
>   sum it used before, so **a cron that stops running costs a query, never correctness**. And
>   `usageMeterFor` reports `yearAsOf`, so a cached figure can never be mistaken for a live one.
>
>   **The current period is deliberately not cached.** It is the number that moves while a merchant
>   is watching it; caching that would cache the thing they are watching change.
>
>   `computeYearSales` duplicates the meter's aggregate rather than sharing it, on purpose: a rollup built
>   from the same code could not disagree, which would make the drift check incapable of finding
>   anything.
>
> - **Drift between the rollup and the ledger is reported at period close** (`driftFor`, surfaced as
>   `orgsWithDrift` on the sweep). **Reported, never repaired** — overwriting the row would destroy
>   the evidence of which side is wrong, and the next nightly run rewrites it anyway. It runs inside
>   its own `try`, so a cache disagreement can never turn a successful close into a failed one.
> - **Sales are counted in US dollars** (`convertedMinor`, D134), and one in a currency with no published rate is
>   excluded *and counted* (`unconvertedRecordCount`). Summing them as zero
>   would understate a merchant's threshold, and inventing a rate would corrupt what they are
>   charged.

> **Recurring membership renewals are verified end to end**
> (`tests/integration/membership-renewal.test.ts`, 9 tests). Driven by **synthetic signed Connect
> events** rather than `stripe listen`, deliberately: the property most worth proving is that
> Stripe's three-day retry cannot grant three periods for one payment, and asserting that needs
> exact control over which invoice id arrives when. Covered: extension by Stripe's *actual* billed
> period; redelivery under a **new event id carrying the same invoice** (the case
> `stripe_webhook_events` structurally cannot catch); a genuinely new invoice still extending;
> reinstatement of a revoked membership; and metering as `digital` with a null `orderId`, net of
> tax, deduped on `renewal:{invoiceId}`.
>
> **What it does not prove:** that real Stripe deliveries verify. These sign with whatever
> `STRIPE_CONNECT_WEBHOOK_SECRET` holds, and the route only HMACs — it cannot know which endpoint a
> secret came from. Everything *after* the signature check is genuine; the signature layer itself
> still needs a mode-matched secret (below).

> **`orgHandler` without a `permission` authorizes every role, including `viewer`.** There is no
> default. Every mutating REST route was gated on 2026-08-11 after a sweep found the whole §1–8
> surface open — it predates roles, and nothing added them. The worst case was
> `PATCH /api/sites/:id` accepting `walletAddress`, the x402 `payTo`, which reopened through a
> second route the exact hole `PUT /api/integrations/:provider` was converted to actions to close.
>
> **Only `actions/[id]` and `integrations/[provider]` may omit it** — they hand off to
> `invokeAction`, which authorizes against the action's own permission. Anywhere else, a mutating
> handler with no `permission` is a bug. The payout address is now refused by name on the site
> routes and moves only through `payments.connectRail`.

> **Webhook secrets are per-endpoint AND per-mode, and nothing can check that for you.**
> `lib/stripe-mode.ts` compares `sk_`/`pk_` prefixes, but every signing secret is a `whsec_…` in
> both modes — so a live-mode secret against a test-mode key is undetectable at startup. The
> symptom is total and silent: every event 400s, **nothing is written to `stripe_webhook_events`**
> (an unverified payload is not evidence of anything), and the only trace is a log line.
> Subscriptions stop mirroring, membership renewals stop extending, refunds stop reconciling —
> while the app looks healthy, because the paths that call Stripe directly still work.
>
> Two things now make it findable rather than invisible:
>
> - **A diagnosis on the log line** (`diagnoseSignatureFailure`) naming the likely cause and the
>   fix. It reads the *unverified* payload's `livemode` — deliberately, and only to phrase a hint,
>   never to decide anything. It fires the mode explanation **only** on a genuine signature
>   mismatch; an unsigned scanner request gets told it is an unsigned scanner request.
> - **A mode check on the verified event**, which records `ignored` with a reason and answers
>   `200`. A live event reaching a test-keyed deployment is a real misconfiguration, but retrying
>   for three days cannot fix it.
>
> **Locally, one command covers both streams** (verified working 2026-08-11):
>
> ```bash
> stripe listen --forward-to localhost:3000/api/webhooks/stripe \
>               --forward-connect-to localhost:3000/api/webhooks/stripe
> ```
>
> **It prints one secret, and both env vars get that same value.** The Stripe CLI registers a single
> ephemeral endpoint per account and reuses its signing secret, so running `listen` twice does *not*
> yield two secrets — there is no way to get distinct ones locally. Identical values are correct
> here and verify both streams.
>
> That is safe because `secretFor()` chooses which **variable** to read; equality between them is
> not the hazard. The hazard is *falling back* when one is unset, which it refuses to do — sharing a
> value by accident when only one endpoint is configured would make an unverifiable event look
> verified.
>
> **Nothing checked that Stripe still *sends* these, and now something does.** The receiving half
> is well covered — signatures verified, events claimed by id, handlers tested. The sending half is
> configuration in a dashboard, invisible from here: unsubscribing an event produces no error, no
> log line and no failing test, and the capability simply stops. `pnpm stripe:webhooks` reads
> `lib/payments/webhook-events.ts` — the manifest of what each rail depends on, and what breaks
> without each event — and reports the difference against Stripe's own endpoint list. It is
> read-only, so run it **with the live key**, which is the configuration that bills merchants.
>
> The manifest is a second list of event types beside the route's `HANDLERS` map, so a unit test
> asserts every required event still has a handler. A required event with no handler would report as
> correctly subscribed while nothing acted on it — a green check over a dead wire.
>
> Two things it cannot do. Stripe does not reliably expose which endpoint listens to connected
> accounts, so the rail is **inferred from the subscribed events** and reported as `unknown` rather
> than guessed when the signal is ambiguous. And an empty list in *test* mode is normal, not a
> fault: `stripe listen` registers an ephemeral endpoint this API never returns.

> **Genuine Connect delivery is proven, and it took the CLI to do it** (2026-09-08). Every Connect
> row before that carried a synthetic id — hand-signed probes POSTed at the URL — which tests the
> handler and not the wire. `stripe listen --forward-connect-to` plus
> `stripe trigger invoice.created --stripe-account acct_…` produces a real Stripe-generated,
> Stripe-signed event, and `evt_1UDIuh…` verified, resolved its tenant from the event's `account`,
> and reached the correct branch. Note what each half proves: this is the **receiver**, in test mode,
> through the CLI's ephemeral endpoint; the production endpoint's *subscription list* is proven
> separately by `pnpm stripe:webhooks`. Neither substitutes for the other.

> **In production the two are genuinely different**: two endpoints created in the Stripe dashboard,
> one with "Listen to events on Connected accounts" checked, each with its own secret. That is the
> configuration the two variables exist for.

> **The billing sweep is what finally calls all of this** (`docs/API.md` §25, D41).
> `GET /api/cron/billing` runs `0 3 1 * *` and does two steps per org: `billing.closePeriod`, then
> `billing.invoiceAssessments` for anyone holding an unbilled assessment — including rows stranded by
> an earlier failure, since `assessmentBillable` re-checks every reason each attempt. Before it,
> both were reachable only by a human invoking them on the right day, which meant crossing a
> threshold did not reliably produce a charge.
>
> **Two traps if you touch it:**
>
> - **It mints a `system` actor over HTTP, and that is a permission bypass with a secret in front of
>   it.** `authorize()` grants a system actor everything and `assertStepUp()` waives its factor —
>   both written when system actors were unreachable from a request. `lib/cron/auth.ts` is now the
>   only thing standing there. Never add a second minting path, and never let `CRON_SECRET` default
>   to empty.
> - **Never close the current period.** `previousPeriod()` is the only safe input and
>   `billing.closePeriod` refuses anything unfinished. Closing a live month freezes a partial one,
>   and because close is idempotent on `(orgId, periodStart)` the remainder is then never assessed —
>   the merchant is undercharged and every surface still reads as settled.

Contract `docs/API.md` §17 and §25; the fee engine is specified in `docs/PRICING.md` §4. Stripe
Billing for subscriptions, **Stripe Connect** for merchant payments (D4; Markii Payments, D56).

**Build the metering ledger before commerce launches, not after.** Retrofitting a fee ledger over
historical orders is lossy and painful.

- **Usage records are immutable and written at event time** — one row per sale, refund, and lost
  chargeback **per fee class**. **Never compute fees from a live join over `orders`**: orders
  mutate, ledgers must not.
- **Every record carries `product_class`** (`physical` | `digital`, D39). Physical and digital bill
  at different rates above **one yearly threshold** (D120), so a mixed basket writes two records and a
  period closes into two assessments. The class is decided at *write* time by
  `lib/commerce/product-class.ts` — a product that delivers a file (§18.8) or confers a membership
  (§18.9) is digital — and frozen there, because a merchant detaching a file later must not move
  last quarter's sales onto a different rate. A null class means "metered before the split";
  the meter reports those separately rather than bucketing them into either.
- Store both the original and the US dollar amounts **with the rate used** (D134). Never retro-recompute.
- **Test-mode orders never count** — enforce at write time, not by filtering at read time.
- **Idempotency keys on every write.** Stripe webhooks retry; double-counted revenue is a billing
  dispute with a merchant.
- Nightly rollup for the live meter; **authoritative recompute from records at period close**, with
  an alert on drift between the two.
- The marginal formula in §4.3 — only the slice above the threshold is billable. Round half-even.

**Stripe webhooks — the receiver is now built** (`/api/webhooks/stripe`,
`lib/payments/stripe-webhook.ts`), deliberately **ahead of** the routes it will feed: an event
dropped while a handler was missing is never redelivered, so the endpoint has to exist before the
first capability that cares. It verifies the signature (HMAC-SHA256 over `${timestamp}.${rawBody}`,
constant-time, 5-minute tolerance, hand-rolled like the SigV4 and SNS code), claims the event by
Stripe's own id in `stripe_webhook_events` so a redelivery collides rather than replays, and
records `received` / `processed` / `ignored` / `failed` with a mandatory reason on the last two.
**Connect and platform events use separate signing secrets and the route never falls back between
them** — an event with `account` is a merchant's, one without is Markii's own.

**Six handlers are live**, covering everything the card rail depends on. `account.updated` and
`account.application.deauthorized` keep each merchant's Connect connection and card-rail eligibility
current — `chargesEnabled` is the gate, because connected is not the same as able to take money.
`payment_intent.succeeded` is the **authoritative** completion signal (a browser can be closed
mid-redirect, and its word was never evidence anyway); `payment_intent.canceled`
releases the reservation, and `.payment_failed` leaves it, because another card may follow (D96). `charge.refunded` and `charge.refund.updated` reconcile refunds
— see below. They resolve the tenant by matching the event's `account` against stored connections,
so an event for an unknown account resolves to nothing rather than to somebody. Add further handlers
to the `HANDLERS` map as each capability lands; until then every recognised type is recorded as
`ignored` with a reason, never silently dropped, and **no billing state changes**.

**The two refund handlers flag rather than fabricate**, and that is the whole design. Under Connect
Standard a merchant can refund from their own Stripe dashboard whenever they like, and Markii would
otherwise never know: the order would keep showing `paid`, the meter would keep counting a reversed
sale, and the stock would never come back. But a Stripe charge does not say which lines were
returned, whether to restock them, or how much of the money was tax and shipping — and `computeRefund`
refuses to guess, because guessing there meters revenue that never existed (D36). So `charge.refunded`
writes the discrepancy onto the order timeline and leaves the merchant to record it properly.

`charge.refunded` reads the order **`for update`**. Markii's own refund path calls Stripe while
holding that same lock and commits immediately after, so the event routinely arrives before the
refund row exists — an unlocked read would see a stale `refundedMinor` and report the platform's own
refund as one issued behind its back.

**`charge.dispute.closed` does write to the ledger** (2026-12-22), because a lost dispute leaves nothing
to guess: the bank took the money, so `lib/payments/reversed-sales.ts` takes the same share off net sales
and returns the fee. It works from Stripe's running total less what the ledger already holds, under the
order lock, so a redelivery writes nothing. `orders.refund` then credits only what is left of the sale,
since a merchant may record a refund afterwards to restock. **Known limit:** Stripe can, rarely, turn a
lost dispute into a won one later; the sale and the fee are not put back.

### 4. Phase C — commerce core

Contract `docs/API.md` §18. The largest phase. Order within it:

1. ~~**Variants and options**~~ — done
2. ~~**Inventory as an append-only ledger**~~ — done
3. ~~**Collections** (manual + rule-based), **customers**~~ — done
4. ~~**Cart and checkout**~~ — done on both rails. The card rail creates a PaymentIntent as a direct
   charge on the merchant's connected account and verifies it **server-side** at `/complete`; a
   browser posting "it worked" is a free-goods bug, exactly as it would be on x402
5. ~~**Discounts**, tax, shipping rates~~ — done, **including Stripe Tax** (2026-08-17): calculated
   on the merchant's own connected account, cached per cart because Stripe bills them per
   calculation, and recorded as a tax *transaction* only after payment succeeds — the half that
   backs their filing and cannot be reconstructed later. **Gift cards are deferred until further
   notice (D33)** — do not build, and do not let schema anticipate them
6. ~~**Orders**: refunds, cancellations, manual fulfillment status, timeline~~ — done, **including
   executing a card refund on the rail** rather than only recording one (`method: "processor"`).
   x402 refuses permanently: its settlement is final and no key here can reverse it
7. ~~**Digital delivery** — signed expiring URLs, download limits, licence keys~~ — done
8. ~~**Membership gating** (§18.9) and the **shopper login** it required (§18.3)~~ — done 2026-08-03
   (D34). The blocker was neither of the two the docs named: there was **no shopper identity**, so
   gating would have enforced nothing. A refund revokes conferred memberships, scoped to the
   refunded lines. **Content** gating is still Phase D (no content model). Memberships **do**
   auto-renew since 2026-08-10 — Stripe Subscriptions on the merchant's own Connect account,
   extended by `invoice.paid` (`docs/API.md` §18.9); this said they did not until 2026-10-08
9. ~~**Storefront search** (G6)~~ — done 2026-09-13. A stored generated `tsvector` on `products`
   (migration `0039`) with a GIN index; `lib/storefront/search.ts` ranks full-text matches and
   falls back to a substring match on name and SKU for what the `english` stemmer cannot see.
   `/search` is the page and `/api/search` the JSON, both over one `searchProducts`, and
   `agent.md` documents the endpoint as the retrieval path that replaces crawling. **Not gated on
   `agentDiscovery`** — that switch withholds the documents that advertise the store, and search
   is a read over the catalogue the product pages already serve to anyone. It had sat in the
   decision register as "Phase C" without ever reaching this list, which is how it was missed
   while everything above it shipped.
10. ~~**Auth rate limits** (G12)~~ — done 2026-09-13. `lib/auth/rate-limits.ts` over the existing
    counter store: sign-up, sign-in and password reset, merchant and shopper alike, limited per
    client address **and** per subject (email, or email domain for sign-up) in one pass. **Counted
    before validation**, or a script spraying malformed bodies would never be counted. Keys hold a
    hash of the subject, never the address — `rate_limit_counters` is not a list of everyone who
    has ever typed into a form — and the nightly cron now sweeps rows whose window ended a day ago,
    because "bounded by distinct callers" stopped being a bound once callers were email addresses.
    **Supabase's own auth limits could not do this**: every auth call is server-side (D30), so
    Supabase sees Vercel's address for everyone, and one password-spraying run would spend the
    whole platform's allowance. The integration test carries its own `x-forwarded-for` per request
    (TEST-NET-2), so each test controls which address it is counted against — and it waits for
    room in the window, since a fixed window that resets mid-loop is the documented trade, not a
    bug. (This said a dev server is addressless. It is not: it records direct requests as `::1`,
    so a full integration run shared one address and tripped the sign-in limit in eleven files'
    setup. Since 2026-10-08 every test `Client` sends its own TEST-NET-3 address.)
11. ~~**Stripe Tax on Markii's own subscription** (G3)~~ — done 2026-09-13. `automatic_tax` on
    every platform-account subscription create, change and preview, decided by
    `lib/billing/platform-tax.ts` from two facts reported apart: Tax active on the platform
    account (`GET /v1/tax/settings`, cached ten minutes) and a billing address on the org
    (migration `0040`, set through `billing.updateBillingAddress`, which writes it to the Stripe
    Customer in the same transaction). **No address → created untaxed and said so**, not refused;
    the address arriving later enables tax on the live subscription from the next invoice. The
    first-subscription preview is Stripe's when tax applies (`create_preview` with
    `customer_details` — address only, it refuses an email), so the merchant approves the taxed
    amount. Idempotency keys on create carry the tax flag, because Stripe refuses a reused key with
    different params. Verified against real Stripe in `stripe-platform-tax.test.ts` (opt-in), and
    falsified: forcing the flag off makes the test fail on Stripe's own object.
12. ~~**Dunning ladder** (D10)~~ — done 2026-09-14, the day the owner decided it. `lib/billing/dunning.ts`
    is pure: a step from `past_due_since` and the clock, never stored, for the same reason
    standing and membership status are derived. The mirror is the **only writer** of that
    timestamp — set on the way into `past_due`, **kept through `unpaid`** (Stripe giving up is a
    later rung, not a new episode), cleared by anything that grants. **Three questions, answered
    once**: `storefrontHeld` / `writesHeld` / `growthHeld` on a standing replaced every
    `state === "expired"` at the gates, which is how the ladder reached the invoke gate, the
    method-keyed REST gate, `siteHalted`, `loadSite` and `assertPurchasable` in one change rather
    than the ones someone remembered. The growth rung is the exception: going live and minting
    tokens are v1 routes the method-keyed gate cannot tell from a typo fix, so `assertGrowthAllowed`
    is called by name in the four places that grow. Emails ride the 09:00 cron beside the trial
    reminder, claimed in `dunning_notices` per episode and step. Falsified by moving the
    storefront hold to the writes rung: the day-14 test fails on the storefront page.
13. ~~**Collections on the storefront**~~ — done 2026-09-14. §18.2 had been live since July with a
    `publishedAt` documented as "invisible to storefronts until published", and nothing rendered a
    collection at all, so the switch gated nothing. `/collections` and `/collections/{handle}`
    (`lib/storefront/collections.ts`: published only, enabled products only, `membersOf` for the
    order and the rules), `CollectionPage` + `ItemList` JSON-LD, and `## Collections` in
    `llms.txt` and the sitemap through the shared bundle. Falsified: dropping the published filter
    serves a draft handle 200. Found by reading §23's PLANNED rows, three of which — `/cart`,
    `/account`, and this — were stale in the two directions this file warns about.
14. ~~**API token rate limit on the REST surface** (G12)~~ — done 2026-09-15. The MCP limiter
    keyed on the token, and the same token on `/api/*` was keyed on nothing, so the ceiling was
    routable around. `lib/auth/token-rate-limit.ts` is consumed in `orgHandler` after
    `requireAuthContext` and before the permission check — the same choke-point argument that put
    the audit request context in `requireAuthContext`: every token-accepting route is wrapped by
    it, so a route added tomorrow is limited without opting in. The budget rides every token reply,
    error replies included; cookie sessions are not counted. **The REST ceiling must stay above
    MCP's** — `read_*` tools forward in-process to these handlers with the caller's token, so an
    MCP read lands on both counters, and `lib/rate-limit.test.ts` pins the ordering. Falsified:
    making the budget a no-op fails five of the six integration tests at their own assertions
    and leaves the cookie test green.
15. ~~**Sign-up review digest** (G12)~~ — done 2026-09-15. The daily cron groups the last day's
    `organizations.billing_email` by domain and mails Markii's inbox the domains at or over
    `SIGNUP_REVIEW_THRESHOLD`, every org listed (`lib/auth/signup-review.ts` pure,
    `signup-review-sweep.ts` the I/O, template `signupReview`). Three rules: **quiet days send
    nothing** (an empty digest trains its reader to archive it), **the platform's own domain is
    excluded** (an address at `ROOT_DOMAIN` is staff, a seed or a test fixture — and without this
    every integration run would page support about its own orgs), and **it enforces nothing**.
    Not claimed before sending, unlike the merchant-facing sweeps: a duplicate to Markii's own
    inbox costs a second read, not a complaint on Markii's reputation. Verified with a real Resend
    send to `delivered@resend.dev`; falsified by moving the threshold to `>`.
16. ~~**Org suspension — the operator's action** (G12)~~ — done 2026-09-15, `docs/API.md` §26.
    Four pieces, and the order they were found in is the lesson. **A new actor kind, `operator`**,
    rather than a `user` with a borrowed org: the resolver authorizes a `user` from their staff row
    in `orgId`, which an operator must not have, so it needed its own branch — one that grants
    `platform.*` and nothing else. **A permission no role holds**: `owner` and `administrator`
    resolve to the whole `PERMISSIONS` array, so `platform.operate` lives in a separate
    `PLATFORM_PERMISSIONS` or every merchant could suspend themselves; the MCP toolset test that
    said "an administrator gets every action" went red and now says "every action but
    `platform.*`", which is the property. **Derived standing**: `suspended_at` is read into
    `accountStanding` ahead of every billing state, so all five column-enumerating selects had to
    learn the new columns — the compiler found them, which is the argument for `StandingOrg` being
    a `Pick`. **The gate exemption**: `invokeAction` holds `platform.*` out of
    `assertAccountStanding` beside `billing.*`, or `unsuspendOrg` refuses itself; falsified, and it
    does. One wording correction while building: the reason is **not** a private note — it is the
    input of an audited action the merchant's admins can read, and that is right, so the comments
    now say to write it for them.
17. ~~**The admin dashboard** (G12)~~ — done 2026-09-15, same day, on the owner's ask. Three read
    routes (`/api/admin/overview`, `/api/admin/orgs` with search and a standing filter,
    `/api/admin/signups` — the digest's grouping over 1–30 days) and `operator: boolean` on
    `/api/me`, plus the screens under `app/(platform)/(admin)/`. **The operator is `support@markii.shop` in
    production** — set `PLATFORM_OPERATOR_EMAILS` there; the owner's own merchant account is not
    an operator. Two things found by looking at the rendered pages rather than the JSON: the
    merchant's audit log offered **Undo** on the operator's suspension (now masked — it could only
    be refused), and the dashboard overview's Readiness card said *"Authentication required"* for
    every merchant because the page used the browser client from a server render (fixed).
18. ~~**Operator MFA reset** (G12)~~ — done 2026-09-25, `docs/API.md` §26. `platform.resetMfa`:
    factors deleted via Supabase's admin MFA API, unused recovery codes voided, every session
    ended (`revokeAllUserSessions`), notice queued to the **account** email. The Supabase call is
    in `run`, before any write, for the same reason a processor refund is. Required
    `verification` note, recorded in the diff so the merchant can read it. Operators cannot reset
    themselves. Verified against real GoTrue in `platform-mfa-reset.test.ts` (old session dead,
    next sign-in gated to enrol, re-enrolment works); falsified by skipping the session
    revocation. The notice goes to Resend's sandbox in tests, because fixtures live at
    `@markii.shop`, where a bounce would land on Markii's own reputation.

19. ~~**Abuse and quota controls** (G12, G5)~~ — done 2026-10-07, the three left open in G12.
    **Merchant sending caps** in `sendMerchantMail` (`lib/email/sending-cap.ts` pure,
    `sending-cap-guard.ts` the one query): trial 100/day, new paying accounts 1,000/day for 30
    days, established uncapped, and probation at 100 for any account over AWS's review rates —
    status `capped`, surfaced on `/api/settings/email` as `sendingLimit`. **Storefront fair use**
    in `proxy.ts` (240/min per store and address, `429` + `Retry-After`), with `_sites` added to
    the matcher so the path is not a way around it. **Counted after the response** through
    `waitUntil` and refused from a per-instance memory of the refusal: awaited, the counter put
    ~160 ms in front of every storefront request on a dev machine, on a path `lib/domains` had
    made query-free on purpose; and **per-link download fair use** (10/day,
    keyed on the grant id). **The G5 storage allowance is enforced** at upload from `lib/plans.ts`
    (`MEDIA_QUOTAS` was a second copy of the numbers and is gone); delivery stays reported and
    unbilled. Falsified three ways: the cap removed (the send went `not_configured`), the quota
    check removed (`201`), `_sites` excluded again (the path request went uncounted). Building it
    found `delivery.test.ts`'s `localDownload` double-prefixing `/_sites/{slug}` on
    `ROOT_DOMAIN=localhost`, so six download tests had only passed against a real root domain.

20. **Merchant agents — the Catalog agent** (D47) — backend live 2026-10-15, in beta; screen
    pending. Not struck through because the family is open: Inventory, Pricing and Orders agents
    are next in the same shape. `docs/API.md` §27 is the contract and `lib/ops-agents/` the code;
    migration `0043` adds `agent_sessions`, `agent_proposals` and `agent_usage`. Three things to
    keep when adding the next agent: **its write surface is an allowlist of registry action ids**
    (`catalog/allowlist.ts`) with a unit test pinning it; **propose tools come from
    `proposeTools()`**, never hand-written beside the action; and **reads take a `ReadScope`** with
    the asker's `storeIds`. Prerequisite found on the way: product editing was never a registry
    action (`PATCH /api/products/:id` wrote directly since v1); it is `catalog.updateProduct` now.
    Create, delete and duplicate are still v1 routes outside the registry.

> **Two things this uncovered, both worth knowing.**
>
> `carts.customerId` was **never populated by anything** — so every order was recorded as a guest's,
> which silently emptied customer order history, left digital-delivery grants unattributed, and made
> per-customer discount limits uncountable. Invisible rather than wrong, because until shopper login
> existed there was no one to attribute to. `attachShopper()` claims the cart at checkout, which is
> also where a shopper who signs in *after* filling a basket gets picked up.
>
> A `source = 'purchase' ⇒ order_id IS NOT NULL` check in `0019` contradicted that column's
> `on delete set null` and made any order that had granted a membership **undeletable**. Dropped in
> `0020`; the integration suite's own cleanup is what found it.

**Checkout rules that are not negotiable:**

- **Recompute prices, discounts, tax, and totals server-side.** Never trust client-supplied amounts.
- **Reserve inventory at payment authorization**, release on expiry or failure. Concurrent checkout
  of the last unit is a real race — solve it with a database transaction or constraint, not an
  application-level read-then-write.
- Card data goes only to Stripe-hosted elements (PCI SAQ-A).
- **Write the usage record** (§3) on order completion — both for card checkout *and* the existing
  x402 path, which must flow into the same order pipeline.

**Digital delivery matters more than usual** — it is the beachhead (D5). Serve files with **signed,
expiring URLs directly from storage, never proxied through a route handler**: proxying pays
bandwidth twice and risks function timeouts on large files. Signed URLs also give download-limit
enforcement for free. Meter storage and egress per org against the G5 quotas.

### 5. ~~Readiness computation~~ — done

Rule-based and deterministic — **no model inference**. `docs/PRICING.md` §"Margin check" makes this
a cost constraint, not just a preference: per-product inference on every plan would exceed every
other infrastructure line combined. Scores derive from real catalog data; contract `docs/API.md` §9.

> **Built.** `lib/readiness/` — `rules.ts` (pure findings), `score.ts` (pure arithmetic),
> `compute.ts` (loads facts, merges decisions, snapshots). Routes: overview, issues, issues/:id,
> export, history, products matrix. Triage is the `readiness.updateIssues` action.
>
> Three decisions worth not re-arguing:
>
> - **Issues are recomputed per request, never stored.** A stored issue goes stale the moment
>   someone edits a product. Only merchant *decisions* persist, keyed by an issue id derived
>   deterministically from the rule and its subject — that determinism is what makes a dismissal
>   survive the next recomputation.
> - **Scoring is per subject, then averaged.** Each product and store loses points for its own
>   issues; a component is the mean. A flat per-component penalty floors at zero and stops moving,
>   so a merchant with fifty broken products would see no change after fixing forty-five.
> - **A rule may only check a field the platform offers.** The §11 agent-data extension is Phase E
>   and does not exist, so nothing scores a merchant on it — that would be a fabricated criticism.
>   Those groups are reported in `notMeasured` with the reason.

### 6. Email plumbing — mostly done

> **Built 2026-08-02** — `lib/email/` (`ses.ts` + `sigv4.ts` transport, `identity.ts`,
> `suppression.ts`, `sns.ts`, `templates/`), the `email_identities` / `email_suppressions` /
> `email_deliveries` tables (migration `0018`), `GET /api/settings/email`,
> `POST /api/webhooks/ses`, and five §22 actions. Order confirmation, shipping, refund,
> cancellation and digital-delivery mail is wired into `orders.*` and checkout completion.
> Full contract in `docs/API.md` §24.
>
> **Nothing sends from this deployment** — SES has no credentials — and that is visible rather
> than silent: every attempt writes an `email_deliveries` row with `status: "not_configured"`,
> the order timeline gets `email_failed`, and `/api/settings/email` says so.
>
> ⚠️ **Migration `0018` shipped with the code but was not applied to the hosted database** — that
> gap was found on 2026-08-02 and closed with `pnpm db:migrate` (19/19 applied). Until then all
> three email tables were absent, and the integration suite failed **22 tests** with
> `relation "email_identities" does not exist`. Generating a migration is not applying it: the
> hosted project needs `db:migrate` in the same change that ships the schema, or the next person
> to run the suite debugs a phantom code bug.

`lib/email/` exposes `sendPlatformMail()` (→ Resend, `markii.shop`) and `sendMerchantMail()`
(→ SES, the merchant's verified domain). Callers pick the **stream**, never the provider.

**The transport is hand-rolled SigV4 over `fetch`, not `@aws-sdk/client-sesv2`** — SES v2 is a JSON
REST API and `ses.ts` is the whole client, where the SDK would put a large dependency tree on a path
that runs inside order completion. The cost is that the signing has to be right, so `sigv4.test.ts`
pins it to **AWS's own published vectors** rather than to "a real request worked once": a wrong
signature yields `403 SignatureDoesNotMatch` with no hint which of the six canonical lines was
malformed.

Three things shape the design, and each is a rule rather than a preference:

- **No fallback to Resend, ever.** A merchant's order confirmation leaving from `markii.shop` puts
  their bounces on Markii's sending reputation. **Amended by D44 (2026-08-16):** without a verified
  domain merchant mail *does* send, from the storefront's own `accounts@{slug}.{ROOT_DOMAIN}` —
  still SES, still the store's name, never bare `markii.shop` and never Resend. A store that takes
  an order and sends nothing is broken, and for a digital product the missing email *is* the
  product. The verified domain always wins when it exists.
- **Suppression is checked before every send**, and it is what keeps the SES account alive: AWS
  suspends above ~5% bounce or 0.1% complaint, measured **across the whole account**, so one
  merchant mailing a dead address can cut off every merchant on the platform.
- **The bounce webhook is signature-verified, and the certificate URL is host-checked before it is
  fetched.** An unverified endpoint is a remote suppression button.

Done since this section was written (verified 2026-08-18):

- ~~SES **sandbox escape**~~ — production access granted in **`us-west-2`**. Everything in SES is
  per-region, so `AWS_REGION` must name that region or sending is still sandboxed.
- ~~An SES **configuration set** with an SNS destination~~ — `my-first-configuration-set` →
  `markii-suppression-feed` → topic `markii-ses-feedback` → `/api/webhooks/ses`, **Confirmed**, and
  it has since carried a real bounce end to end.
- ~~Shopper auth mail through Supabase's **Send Email Hook**~~ — built:
  `app/api/webhooks/supabase-email/route.ts` + `lib/email/auth-hook.ts`. **Enabling the hook is a
  cutover, not a toggle**: Supabase stops sending auth mail project-wide the moment it is on, for
  both identity domains, so a bug there removes email rather than degrading it.
- ~~Abandoned-cart mail~~ — built (D27): hourly cron, opt-in per storefront, one reminder per cart.

Still outstanding, and none of it is code:

- A merchant's **own verified sending domain** is still what a *branded* sender requires. It is no
  longer a blocker on sending itself (D44) — `UNVERIFIED_SENDING_DOMAIN` nags until it is done.

Not built:

- ~~Secure Email Change~~ — built (`app/api/auth/update-email/route.ts`, `email_change_current` +
  `email_change_new` in `lib/email/auth-hook.ts`); listed here as missing until 2026-09-13.
- Broadcast/campaign sending — **deferred until further notice (D43)**, and the blocking
  prerequisite is reputation isolation: SES suspends on account-wide rates, so one merchant's
  campaign can cost every merchant their order confirmations.

---

## Rules that will otherwise be broken

**Actions are the only mutation path.** No route handler mutates state outside the registry —
otherwise the UI and agents drift apart, which is the failure this design exists to prevent.

**Authorization lives in the action registry, never Postgres RLS.** But **enable RLS deny-by-default
on every table anyway** — it costs nothing and means a leaked anon key exposes nothing. Do not drift
into RLS-based authorization: two authorization systems that disagree is worse than either alone.
**The service-role key must never reach the browser** — server-side only, never `NEXT_PUBLIC_*`.

**Money:** integer minor units, explicit currency, no float maths. New fields take a `Minor` suffix;
the older `Cents` fields in §1–8 stay as they are.

**Never hold merchant funds.** Payments are direct charges that settle to the merchant's own account;
Stripe pays Markii its sales fee out of a card sale above the threshold (`application_fee_amount`, D59),
and nothing else may use that parameter. Holding or paying out the rest is a licensing boundary, not a
preference.

**`db:push` stops being safe** once real merchants exist — `drizzle-kit generate` plus reviewed SQL.

**Keep `docs/API.md` accurate.** The frontend builds against it and cannot see your code. If a shape
changes, update the contract in the same commit and move the section's status badge when a route
goes live — that badge is the frontend's only signal that something is callable.

---

## Definition of done

- Routed through `defineAction` with a zod schema and a server-checked permission
- Org-scoped via the required-`orgId` query helpers — no unscoped query exists
- Idempotent where it can be retried; transactional where it touches money or stock
- Money in integer minor units with explicit currency
- Usage record written for anything that affects billable volume, on the **net
  sales** base (`subtotal − discounts`), never the order total (D36)
- Errors follow the `{ error: { code, message } }` envelope in `docs/API.md`
- `docs/API.md` updated: shape accurate, status badge moved to ✅ LIVE
- **Tested**: pure money and rule logic gets a unit test in `lib/**/*.test.ts`;
  anything that spans a route, the database, and a response gets an integration
  test in `tests/integration/`. Every bug found in Phase C lived in that span,
  not in the arithmetic — see `tests/README.md`
- `pnpm build`, `pnpm lint`, and `pnpm test` pass; `pnpm test:integration` passes
  before calling a commerce change done

---

> **If `pnpm dev` starts 500ing every page, clear `.next` before suspecting anything else.**
>
> `pnpm build` and `pnpm dev` share that directory, and interleaving them can leave the Turbopack
> dev cache in a state it does not recover from. The symptom is specific and misleading: every
> **page** returns 500 while every **route handler** still answers normally, because only pages go
> through the CSS pipeline — the failure is Turbopack spawning a Node subprocess for
> `@tailwindcss/postcss` and getting `0xc0000142` (Windows `STATUS_DLL_INIT_FAILED`).
>
> It looks like a broken machine rather than a broken cache, and it is on disk, so it survives
> restarting the dev server **and** rebooting. Two facts point at the cache instead: `pnpm build`
> keeps compiling the same CSS successfully, and the module loads fine in a plain `node` process.
> An hour was spent on this on 2026-09-08, including a reboot that changed nothing. `rm -rf .next`
> fixed it immediately.

> **A `Duplicate action id` 500 after editing a registry module is a crashed worker, not a finding.**
>
> `defineAction` still refuses a duplicate id on a cold start (`pnpm test`, `pnpm build`). In
> `next dev` it **replaces** the same id, because Turbopack re-executes the definition module while
> the registry Map survives. Editing `lib/actions/definitions/*` should no longer 500 the dashboard.
> A genuine two-file duplicate will still throw the next time the process starts cold. If a worker
> already crashed on the old throw, restart once before trusting a red test.

## Traps worth knowing in advance

| Trap | Cost if missed |
|---|---|
| Forgetting an org filter on one route | Cross-tenant data leak |
| Running `pnpm build` and `pnpm dev` against the same `.next` | Every page 500s with a Turbopack `0xc0000142`; route handlers keep working, so it reads as a code bug. `rm -rf .next` — see below |
| Adding route folders while `pnpm dev` runs | Existing routes start answering Next's **HTML** 404 page — not the JSON envelope — and whole suites fail at `expected 404 to be 200` (45 tests, 2026-10-15, after `app/api/agents/*` was created under a running server; `.next/dev/types/validator.ts` was also left unparseable). An HTML 404 from a route that exists is the tell. Stop the server, `rm -rf .next`, restart |
| Editing a registry module while `pnpm dev` runs | Used to 500 every action (`Duplicate action id` on hot reload). `defineAction` now replaces in development; a real duplicate still throws on `pnpm test` / `pnpm build` |
| Any auth mutation running in the browser | The session cookie cannot be `HttpOnly` (D30) — XSS in merchant custom code reaches an admin session |
| Computing fees from `orders` instead of usage records | Wrong invoices after any refund |
| Non-idempotent webhook handling | Double-charged merchants |
| Queueing a processor refund as a `ctx.effect()` | Effects run **after** commit and only log their failures — a committed refund row, a credited meter, and restocked units behind a transfer that never happened. Call the rail first, then write |
| An idempotency key derived from the invocation rather than the refund | The retry it needs to survive is a *new* invocation, so the key changes and the shopper is paid twice |
| Read-then-write inventory checks | Overselling the last unit |
| Proxying large file downloads | Double bandwidth cost, function timeouts |
| Service-role key in a `NEXT_PUBLIC_*` var | Full database compromise |
| Skipping the action registry in Phase C | Full refactor when Phase D lands |
| Test-mode orders reaching production totals | Merchant trust, immediately |
