# Markii API Contract — v2

**Audience:** the frontend coding agent building `app/(dashboard)/`.
This document is the source of truth for every backend endpoint. The backend (API routes,
DB, importers, x402, generators) is owned separately — the frontend should **only** call
these endpoints, never touch `lib/db` or Drizzle directly.

- **Database:** Postgres via Drizzle, hosted on **Supabase** (which also provides auth and file
  storage). Requires `DATABASE_URL` in `.env.local`. Migration from Neon is a driver swap with the
  schema unchanged — `docs/DECISIONS.md` §D6.
- **Auth:** none (single-tenant hackathon admin). All `/api/*` routes are open. The role model in
  §15 is a **UI construct only** — nothing is enforced server-side yet.
- **Base path:** all dashboard endpoints live under `/api/*` as Next.js route handlers.

## Status legend

Markii is a full commerce platform (`docs/PLAN.md` v3); the AI-legibility layer is its
differentiator rather than its whole scope. Sections
carry an explicit status — **never call a `PLANNED` endpoint and never fake its response**:

| Badge | Meaning |
|---|---|
| ✅ **LIVE** | Implemented in `app/api/*` today. Call it. |
| 🟡 **PLANNED** | Contract agreed, route not built. Frontend defines the typed service; screens show *configuration required* / *not yet measured* until it lands. |

| § | Area | Status | Phase |
|---|---|---|---|
| 1–8 | Overview, sites, categories, products, import, analytics, finances, integrations | ✅ LIVE. **Breaking, 2026-08-14:** `customDomain` is no longer a writable site field — the site routes refuse it by name and it moves through `domains.*` (§2). Only a **verified** domain routes | — |
| 9 | Readiness & catalog health | ✅ LIVE — rule-based, deterministic, no model inference. Issues recomputed per request; only merchant decisions and daily score snapshots persist | **C** |
| 10 | Channels | ✅ LIVE 2026-12-28 (D159, D160; migration 0088, applied) — status of every channel, and product files for Microsoft, Meta and ChatGPT | E |
| 11 | Product agent-data extension | Partly ✅ LIVE 2026-12-28 (D160; migration 0088, applied): `brand`, `gtin`, `condition`. The rest is 🟡 PLANNED | E |
| 12 | Agent Test Lab | ✅ LIVE 2026-12-28 (D162; migration 0088, applied) | E |
| 13 | Orders (promoted) | ✅ LIVE — list, export, `GET /api/orders/:id` (lines, refunds, fulfillments, timeline), and the §18.7 order actions. The extended entity's speculative fields are not built | C |
| 14 | Sales analytics (funnel, sources, searches, export) | ✅ LIVE 2026-12-28 (D161; migration 0088, applied) | E |
| 15 | Automations, activity, notifications, team | 🟡 PLANNED | E |
| 16 | Accounts, organizations, staff | ✅ LIVE, complete (this cell said "partial" until 2026-11-26 while its own text said complete) — `/api/auth/*`, `/api/me`, `/api/org`, `/api/org/staff*`, `/api/org/tokens*`, `/api/org/switch`, **org scoping of §1–8**, and **MFA** (`/api/auth/mfa*`, enrol · challenge · recover, D40) are ✅ LIVE; the **audit log** (`/api/org/audit`, 2026-09-06) and **sessions** (`/api/org/sessions*`, 2026-09-07) are ✅ LIVE. **§16 is complete** — every `*_API_LIVE` constant in `lib/api/org.ts` is now `true`. (Tokens and org switching were listed as planned until 2026-08-03, and **MFA until 2026-08-18** — all three were already routed.) Frontend: `/dashboard/settings/account`, `/dashboard/settings/team`, `/dashboard/settings/audit`, the sidebar org switcher, `/mfa/*` | **A** |
| 17 | Billing, plans, metering, threshold fees | ✅ **LIVE, and merchants are charged** (corrected 2026-08-18 — this row claimed "nothing is charged" long after it did). Usage ledger, threshold fee engine, meter, plan catalog, entitlements, period-close assessments, the **Stripe webhook** (verified + idempotent, platform **and** Connect handlers), subscriptions, plan changes with a Stripe-computed proration preview, cancellation at period end, payment methods, invoice history, and **threshold-fee invoicing onto the same invoice**. Scheduled monthly (§25). Chargeback Assist can be bought since 2026-12-28 (D166) | B |
| 18 | Commerce core (variants, inventory, collections, customers, cart, checkout, discounts, tax, shipping, **memberships**) | ✅ LIVE except §18.5 **gift cards, ⛔ deferred** (D33) — the one reason this row is not marked complete. **Members-only posts and pages** ✅ LIVE 2026-11-26 (§18.9, migration 0054). Still open in §18.1: `PATCH`/`DELETE /api/variants/:id` REST aliases (writes are actions) and per-location stock allocation (holds sit on the default location; levels sum all). §18.1–18.6 ✅ LIVE, including the §18.4 card rail (Stripe Connect direct charges) and **§18.6 Stripe Tax** (2026-08-17); §18.5 gift cards are ⛔ **deferred** (D33). §18.7 order operations (incl. **processor-executed card refunds**), §18.8 digital delivery, and §18.9 membership gating + shopper login ✅ LIVE — **including recurring/auto-renewing membership billing** (Stripe Subscriptions on the merchant's own Connect account; this row claimed otherwise until 2026-08-18). `STRIPE_CONNECT_WEBHOOK_SECRET` is **set and verified in production** (2026-09-07) — this row called it outstanding for weeks after it was configured. `pnpm stripe:webhooks` confirms the Connect endpoint subscribes to all nine required events including `invoice.created`. Genuine Stripe-generated Connect delivery was proven 2026-09-08 through the CLI (`stripe trigger … --stripe-account`), which this row called unproven for five days after | C |
| 19 | Site builder & content | ✅ LIVE (M1 foundation · M2 editor + preview · M3 brand agent · M4 templates, regions, bindings · M5 agent documents · M6 custom code, scripts, storefront CSP · M7 editor polish, saved blocks · theme packages and exports · content surfaces: redirects, blog, forms, members-only pages). The theme marketplace is §29 (this cell called it unbuilt after it shipped); **multi-language content is §30** | D |
| 20 | Disputes & chargebacks | ✅ **LIVE: on the order, emailed, listed, and replied to with evidence** (2026-12-25, D76; 2026-12-28, D165). Reminders and win rates are the paid Chargeback Assist (D166) | F |
| 21 | Agent Ops add-on | ⤴ **Superseded by §27** (D47, 2026-10-15) — built as free beta merchant agents rather than a last-phase paid add-on; the add-on billing and the settings/audit endpoints remain unbuilt | F |
| 22 | **Action registry & MCP** — agent-native architecture | ✅ LIVE (registry, invoke, dry-run, audit, **undo** — 2026-08-18, and the **MCP server** — 2026-09-07: tools, prompts **and resources**). `undoable` is now derived from an `inverse()` and refused if declared without one, which corrected four actions that claimed it falsely | **Registry: C · MCP: D** |
| 24 | Email — sending domains, deliverability, suppression | ✅ LIVE — SES transport, templates, suppression list, bounce webhook, `/api/settings/email`, §22 actions. **Sending works as of 2026-08-11** (production access in `us-west-2`, verified by a live send). **Customer mail sends even before a merchant verifies a domain** (D44, 2026-08-16): without one it leaves from the storefront's own `accounts@{slug}.{ROOT_DOMAIN}` — still SES, still the store's name, **never bare `markii.shop` and never Resend**. A verified domain always wins when it exists. **The SNS → webhook hop has carried a real bounce end to end as of 2026-08-16** (`tests/integration/ses-suppression.test.ts`, gated on `MARKII_SES_TESTS=1`): a suppression row was written and **the next send to that address was refused**. This row claimed "never carried a real event" until 2026-08-18 | **C** |
| 26 | Platform operations — org suspension | ✅ LIVE (2026-09-15, G12). Operator-only (`PLATFORM_OPERATOR_EMAILS`), registry actions `platform.suspendOrg` / `unsuspendOrg`, `403 ACCOUNT_SUSPENDED` to the merchant's writes, derived per request | — |
| 27 | **Merchant agents** — Catalog agent, assistant | ✅ **LIVE, beta** (2026-10-15, D47). Chat that proposes catalog edits; a person approves each, and approval runs as them. Free with a monthly token cap. Supersedes §21's "build last". **The assistant** (2026-10-17, D48) — dashboard-wide, read-only: answers questions from curated help topics, reads the setup checklist, routes to pages and agents | **D47 · D48** |
| 28 | **Setup checklist** — `GET /api/setup` | ✅ **LIVE** (2026-10-17, D48). First-run checklist derived per request from readiness's own store facts; backs the assistant's `setup_status` tool | **D48** |
| 29 | **Theme marketplace** | ✅ **LIVE** (2026-11-30, D54) · **migration 0055**. Any org lists a store's published design after operator review; paid themes are paid to the designer's own Stripe account, Markii takes nothing | **D54** |
| 30 | **Multi-language content** | ✅ **LIVE** (2026-12-03, D55) · **migration 0057 must be applied first**. A store's own language plus up to six more under `/{code}/`; products, collections, posts and builder documents translated as text; storefront labels translated by Markii | **D55** |

**v3 note.** Markii is now a full commerce platform (`docs/PLAN.md` v3). §16 was a **breaking change
to everything above it**, and as of 2026-07-31 that change has landed: **every `/api/*` route
except `/api/auth/*` now requires a session and is org-scoped**. Unauthenticated calls get `401`;
rows belonging to another org get `404`. Response shapes are unchanged.

**Payment-rail neutrality.** x402/USDC is **one rail among several** (card, Stripe, PayPal,
external processor), not the product identity. Anywhere a payment appears, the rail is a labeled
field — never an assumption.

**No mock data.** Do not add fixtures or mock route handlers for PLANNED areas. Ship real
loading/empty/error states instead. If fixtures are introduced later they sit behind a global Demo
Mode flag with a persistent indicator, and must never be presented as production results.

---

## Conventions

- **Content type:** `application/json` for everything except CSV upload (`multipart/form-data`)
  and CSV export (`text/csv`).
- **IDs & slugs:** every entity has a numeric `id` and a string `slug`. Any path segment
  written as `:idOrSlug` accepts either (`/api/products/42` and `/api/products/blue-tee`
  both work). Slugs are unique per scope (site slugs globally; product/category slugs per site).
  A segment of digits is read as an **id** first, and as a **slug** first when `siteId` is given, so a
  product called "1984" opens by its slug (D125).
- **Slugs made from a name** (D125): accents become plain letters (`Crème brûlée` → `creme-brulee`). A name with no
  Latin letters or digits gets a numbered one: `product`, `product-2`; `category`; `collection`; `store`. The same name
  twice in a store is still a `409`.
- **Scoping by-slug calls (important):** because product and category slugs are only unique
  *per site*, every by-slug request — reads **and** writes (`PATCH`, `DELETE`, `/duplicate`) —
  must pass `?siteId=`. Without it the API resolves an arbitrary same-slug row, which on a
  write silently edits another site's record. By-id calls need no `siteId`. Site endpoints
  are exempt (site slugs are globally unique).
- **Money:** integer cents (`priceCents: 1999` = $19.99). `currency` is ISO 4217 (`"USD"`).
  x402 balances are USDC on Base Sepolia, reported in cents-equivalent (6-decimal USDC
  normalized to cents) plus raw amount.
- **Minor units are currency-defined (D31).** New fields carry a `Minor` suffix and their exponent
  comes from the currency, not from a constant: USD has 2 decimals, **JPY and KRW have 0**, BHD and
  KWD have 3. Any formatter that hardcodes `/100` or forces two fraction digits renders JPY 100×
  wrong. **The decimals are Stripe's** (D136, `currencyExponent` in `@markii/renderer/money`), because the
  amount stored is the amount charged. Never take them from `Intl`, which gives HUF, IDR, COP, ISK and UGX
  none: here they have 2, so 1,500 króna is `150000`. **ISK and UGX take no fraction**: an amount not ending in
  `00` is refused with `400`, and discounts, tax and part refunds in them are worked out whole. **BHD, JOD, KWD, OMR
  and TND amounts end in `0`** for the same reason: 5.12 KWD is `5120`, and `5125` is refused (D137). The largest price or
  order is 2,147,483,647 minor units: above it a price is refused with `400` and a checkout with `409`. **The legacy `Cents` fields in §1–8
  keep their names but are minor units too** (D49, 2026-10-29): checkout always charged
  `priceCents` as the currency's own minor unit, and display now agrees, so ¥1,500 is
  `priceCents: 1500`. They were described as "USD-shaped" until then, and every reader that
  believed it divided by 100.
- **Dates:** ISO 8601 strings (`2026-07-24T18:00:00.000Z`). Date-range filters are
  `?from=` / `?to=` (ISO date or datetime; inclusive). A date without a time is a whole day in UTC, or in the time zone
  named by `?tz=` (`America/New_York`; an unknown one is `400`). The dashboard sends the viewer's own on orders,
  settlements, customers, the audit log and their exports. Analytics is counted by UTC day, so it sends none.
- **Pagination:** `?page=1&limit=20` (default `page=1`, `limit=20`, max `limit=100`).
  List responses are always:

  ```json
  { "items": [ ... ], "total": 123, "page": 1, "limit": 20 }
  ```

- **Search:** `?q=` does case-insensitive substring match on name/slug (and SKU for products).
- **Environment:** `?environment=test|production` (default: both) on every analytics, channel,
  order, and overview read. Responses echo `"environment"` on any object that has one so the UI
  can badge it. Test/sandbox data must never be silently summed into production totals.
- **Data provenance:** any response containing numbers that are not production-sourced carries
  `"dataSource": "production" | "test" | "demo"` at the top level. The UI labels anything that
  isn't `"production"`.
- **Errors:** non-2xx responses are always:

  ```json
  { "error": { "code": "NOT_FOUND", "message": "Product not found" } }
  ```

  Codes: `VALIDATION_ERROR` (400, includes `details` array from zod), `UNAUTHORIZED` (401,
  no session), `FORBIDDEN` (403, session lacks the permission), `NOT_FOUND` (404),
  `CONFLICT` (409, e.g. duplicate slug, also when two identical saves arrive together, D141), `IMPORT_FAILED` (422), `INTERNAL` (500).
  A body that is not JSON is `VALIDATION_ERROR` (400), never a 500 (D151).
  `UNAUTHORIZED` and `FORBIDDEN` exist in the envelope from now on but are only *returned*
  once §16 lands — today no route authenticates. The distinction matters to the UI:
  401 means "sign in", 403 means "signing in again will not help".
- **Mutations:** `POST` create → `201` with the created object. `PATCH` partial update →
  `200` with the updated object. `DELETE` → `200` with `{ "deleted": true, "id": 42 }`.
  All `PATCH` bodies are partial — send only the fields you're changing.

---

## Entities

### Site

```ts
{
  id: number,
  name: string,
  slug: string,                  // used as subdomain: {slug}.markii.shop
  customDomain: string | null,   // read-only here; set via domains.* (§2)
  domainStatus: "none" | "pending" | "verified",
  domainVerifiedAt: string | null,
  domainCheckedAt: string | null,
  domainLastError: string | null,
  status: "draft" | "live" | "paused",
  themeId: "studio" | "atlas" | "noir" | "bloom", // launch storefront theme; default "studio"
  indexed: boolean,              // include in sitemap / allow crawler indexing
  agentDiscovery: boolean,       // serve llms.txt / agent.md
  purchasesEnabled: boolean,     // allow x402 checkout
  paymentProviders: { x402: boolean, stripe: boolean, agentCheckout?: boolean }, // agentCheckout absent = allowed (D57)
  walletAddress: string | null,  // receiving wallet for x402 (Base Sepolia)
  googleSiteVerification: string | null,
  abandonedCartEmails: boolean,  // default false (§24)
  abandonedCartDays: number,     // default 30: days an abandoned cart is kept after it stops working (D80, §24)
  newOrderEmails: boolean,       // default true: email the merchant about each order (D66, §24)
  alertStaffIds: string[],       // default []: which team members get this store's own emails, at most 5; empty is the billing email (D168, §24). PATCH only
  lowStockEmailAt: number | null, // default 5: email the merchant when this many or fewer are left; 0 only when sold out, null never (D81, §24)
  contactEmail: string | null,   // where customers' replies go, and the address order emails name (D106, §24)
  currencies: string[],          // computed: what its products are priced in, main one first; never empty (D122)
  productCount: number,          // computed, read-only
  categoryCount: number,         // computed, read-only
  storefrontUrl: string,         // computed, e.g. "https://demo-store.markii.shop"
  createdAt: string,
  updatedAt: string
}
```

Launch themes (`studio` · `atlas` · `noir` · `bloom`) are applied by the fixed renderer in
`app/%5Fsites/`. They are **not** Phase D builder themes (`/api/themes` stays 🟡 PLANNED).

### Category

```ts
{
  id: number,
  siteId: number,
  parentId: number | null,       // non-null ⇒ this is a subcategory
  name: string,
  slug: string,
  description: string | null,
  imageUrl: string | null,
  enabled: boolean,
  productCount: number,          // computed, read-only
  site: { id, name, slug },      // included on detail responses
  parent: { id, name, slug } | null,
  children: [{ id, name, slug }],// subcategories, detail responses only
  createdAt: string,
  updatedAt: string
}
```

### Product

```ts
{
  id: number,
  siteId: number,
  categoryId: number | null,
  name: string,
  slug: string,
  description: string | null,
  priceCents: number,
  currency: string,              // default "USD"
  sku: string | null,
  stock: number,                 // 0 = out of stock
  images: string[],              // URLs (uploaded-file URLs or external links)
  enabled: boolean,
  suggestedProductIds: number[],
  addOns: [{ productId: number, mandatory: boolean }],
  // Import provenance (§5, migration 0044) — all null for a product made in Markii.
  // Read-only: written by /api/import/commit alone, never copied by duplicate.
  importSource: "csv" | "shopify" | "woocommerce" | "scrape" | null,
  importSourceId: string | null, // the source platform's own id (Shopify/WooCommerce only)
  importSourceUrl: string | null,
  importedAt: string | null,
  site: { id, name, slug },      // detail responses only
  category: { id, name, slug, parentId } | null,
  suggestedProducts: [{ id, name, slug, priceCents, images }], // detail only
  createdAt: string,
  updatedAt: string
}
```

### Order (transaction)

```ts
{
  id: number,
  siteId: number,
  productId: number,
  quantity: number,
  status: "pending" | "success" | "cancel" | "failed",
  amountCents: number,
  currency: string,              // "USDC" for x402, "USD" for stripe
  provider: "x402" | "stripe",
  txHash: string | null,         // Base Sepolia tx hash for x402
  agent: {                       // who bought it (for the transaction popup)
    userAgent: string,           // e.g. "Claude-Agent/1.0"
    name: string,                // parsed friendly name, e.g. "Claude"
    walletAddress: string | null
  },
  product: { id, name, slug },   // included on list + detail
  site: { id, name, slug },
  createdAt: string
}
```

### TrafficEvent (analytics; read-only, written by the storefront layer)

```ts
{
  id: number,
  siteId: number,
  productId: number | null,
  path: string,                  // e.g. "/p/blue-tee", "/llms.txt"
  agentUserAgent: string,
  agentName: string,             // parsed: "Claude", "GPTBot", "PerplexityBot", "Other"
  createdAt: string
}
```

---

## 1. Dashboard overview

### `GET /api/overview`

One call powers the whole main dashboard grid. **`traffic.total` and `topAgents` cover the last 13 months**, not all
time: older page views are deleted (D77, §25).

```json
{
  "sites": { "total": 3, "live": 2, "draft": 1, "paused": 0 },
  "traffic": {
    "total": 1240,
    "last7d": 320,
    "byDay": [{ "date": "2026-07-18", "count": 40 }, ...],   // last 14 days
    "topAgents": [{ "agentName": "Claude", "count": 210 }, ...]
  },
  "finances": {
    "sales": [SalesTotal, ...],      // §7
    "orderCount": 87,
    "testOrderCount": 4,
    "bySite": [
      { "siteId": 1, "siteName": "Demo Store", "siteSlug": "demo-store",
        "sales": [SalesTotal, ...], "orderCount": 40, "testOrderCount": 4 }
    ]
  }
}
```

---

## 2. Sites

> ### Custom domains need proof of ownership (2026-08-14)
>
> `customDomain` **is no longer a writable site field**. `POST /api/sites` and
> `PATCH /api/sites/:id` refuse it **by name** (`400`), the way they already refuse
> `walletAddress`. It moves only through `domains.connect` / `domains.verify` /
> `domains.disconnect`, and **only a verified domain routes**.
>
> It was free text that any `cms.write` role could set, and `proxy.ts` routes on it. So an org
> could write a hostname it did not own into the routing table and answer for it the moment that
> host pointed at Markii — a lapsed domain, stale DNS, a merchant mid-migration. Nothing enforced
> uniqueness either, and the resolver takes `limit 1`: two sites holding one hostname meant
> whichever row the planner returned won, and that could change between deployments.
>
> Ownership is a DNS **TXT** nonce at `_markii-verify.{domain}`. A partial unique index makes
> `verified` exclusive; **pending claims are not exclusive**, so a squatter cannot park a claim to
> lock the real owner out. **The latest proof wins** (D140, 2026-12-27): a hostname another store holds can be claimed, and
> finding this store's TXT record moves it here and disconnects the other store in the same transaction.
>
> **Ownership and pointing are separate facts and are never merged into one tick.** Ownership is
> what Markii gates routing on; pointing (CNAME/A) is what actually delivers traffic. A domain can
> be verified and still not answer, so `pointsToMarkii` is reported alongside the status — and
> `storefrontUrl` falls back to the Markii subdomain until the domain is verified, because printing
> an address that 404s into emails, `llms.txt`, and JSON-LD is worse than printing a plain one.

> **Every write in §2–4 delegates to a registry action (2026-12-25, D65)**, so each is audited and can be
> dry-run: `sites.create`, `sites.update`, `sites.publish` (`/deploy`), `sites.delete`;
> `catalog.createProduct`, `updateProduct`, `duplicateProduct`, `deleteProduct`; and
> `catalog.createCategory`, `updateCategory`, `duplicateCategory`, `deleteCategory`. Paths, bodies and
> responses are unchanged. **`catalog.createProduct` also takes `options` and `initialValues`** (D172, 2026-12-30), as
> `catalog.setProductOptions` does, so a product and its variants are made in one step; `stock` with `options` is
> refused, as each variant has its own. Two answers are new: `DELETE /api/sites/:idOrSlug` and
> `DELETE /api/products/:idOrSlug`, below. `sites.update`, `sites.publish`, `catalog.updateCategory` and
> `catalog.createCategory` can be undone.

### `GET /api/sites`
Query: `q`, `status` (`draft|live|paused`), `page`, `limit`, `sort` (`name|createdAt|-createdAt`).
Returns paginated list of **Site** (includes computed counts — enough to render the grid cards).

### `POST /api/sites`
Body (only `name` required; everything else defaults):

```json
{
  "name": "Demo Store",
  "slug": "demo-store",            // auto-generated from name if omitted
  "themeId": "studio",             // studio | atlas | noir | bloom; default studio
  "indexed": true,
  "agentDiscovery": true,
  "purchasesEnabled": true,
  "paymentProviders": { "x402": false, "stripe": true }, // the default: card (D58)
  "status": "draft"                // wizard's "save for later" = draft, "deploy" = live
}
```

→ `201` **Site**. `409 CONFLICT` if slug taken. A slug is at most 63 characters, not only digits, and not one that reads as
Markii's own (`support`, `billing`, anything with the word `markii`): `400` when sent, `409` when it came from the name
(D125). `PATCH` checks a slug only when it changes. `400` if the body carries `customDomain` or
`walletAddress` — both are refused by name, not stripped (a caller who thinks they set a payout
destination or a domain and did not is worse off than one who got an error).

### `GET /api/sites/:idOrSlug`
→ **Site** (with counts and `storefrontUrl`).

### `PATCH /api/sites/:idOrSlug`
Any subset of the `POST` fields plus `status`, `googleSiteVerification`, `themeId`. Use this for
every toggle on the website slug page:

- pause/enable site → `{ "status": "paused" }` / `{ "status": "live" }`
- indexed toggle → `{ "indexed": false }`
- agent discovery / purchases → `{ "agentDiscovery": false }`, `{ "purchasesEnabled": false }`
- payment providers → `{ "paymentProviders": { "x402": true, "stripe": true } }`
- AI agents completing card checkout → add `"agentCheckout": false` to refuse it (D57). Left out of a
  `PATCH`, the stored choice is kept. It changes what `agent.md` asks of agents; nothing is blocked
- custom domain → **not here.** `domains.connect`, then `domains.verify` (see below)
- x402 payout address → **not here.** `payments.connectRail`

→ `200` **Site**. `400` on `customDomain` or `walletAddress`.

### `GET /api/sites/:idOrSlug/domain` — ✅ LIVE

Custom domain status for one storefront. **Reads DNS live on every call** — a stored
"verified" ages into a claim about the present that nobody re-tested, and this is the surface
where being wrong means telling a merchant their storefront is reachable when it is not.

```jsonc
{
  "siteId": 1,
  "domain": "shop.example.com",   // null when none is connected
  "status": "pending",            // none | pending | verified — only verified routes
  "verifiedAt": null,
  "checkedAt": "2026-08-14T…",    // when domains.verify last ran; null = never
  "problem": "No TXT record found at _markii-verify.shop.example.com…",
  "records": [
    { "type": "TXT",   "name": "_markii-verify.shop.example.com",
      "value": "markii-domain-verification=…", "purpose": "ownership" },
    { "type": "CNAME", "name": "shop.example.com",
      "value": "cname.vercel-dns.com", "purpose": "pointing" }
  ],
  "pointsToMarkii": false,        // read live: does DNS send traffic to Vercel's edge?
  "lookupProblem": null,          // set only when DNS itself was unreachable
  "inUseElsewhere": false,        // another Markii store answers on it until this claim is proved (D140)
  "platform": null,               // null until verified — see below
  "expectedTarget": "cname.vercel-dns.com"
}
```

**Three facts, never merged into one tick.** They fail independently and a merchant needs to know
which one is missing:

| Field | Question it answers | Who fixes it |
|---|---|---|
| `status` | Has the merchant proved they own the hostname? | Merchant (publish TXT) |
| `pointsToMarkii` | Does their DNS send traffic to Vercel's edge? | Merchant (CNAME/A) |
| `platform` | Will Vercel accept it and serve HTTPS for it? | **Markii** |

`platform` is `null` until the domain verifies — Markii does not register a hostname before
ownership is proved, so "not registered" on a pending claim would read as a failure when it is the
correct state. Once present:

```jsonc
{ "configured": true, "registered": true, "misconfigured": false, "problem": null }
```

`registered: null` means **unknown**, not false — the platform was unreachable, and rendering that
as "not registered" sends a merchant off to fix DNS that is fine. `configured: false` means Markii
has no platform credentials, which the merchant can do nothing about; phrase it accordingly.
`misconfigured` is Vercel's own view of the DNS and may legitimately disagree with `pointsToMarkii`
while records propagate.

An **apex** domain gets `A` records instead of a `CNAME`. The suggestion is label-count based and
therefore wrong for `acme.co.uk` — deliberately, since it only orders the table: verification
accepts either record regardless, so being wrong costs a merchant one extra row to read.

Deployment targets come from `SITE_DOMAIN_CNAME_TARGET` / `SITE_DOMAIN_A_RECORD`, which default to
Vercel's documented values. They change **what the merchant is told to publish**, never whether a
domain verifies — ownership is the only gate.

### `GET /api/settings/domains` — ✅ LIVE

Every storefront's domain in one call, for Settings → Domains.

```jsonc
{
  "items": [{
    "siteId": 1, "siteName": "Demo Store", "siteSlug": "demo-store",
    "storefrontUrl": "https://demo-store.markii.shop",   // verified-only, as everywhere
    "domain": "shop.example.com",
    "status": "pending",
    "verifiedAt": null,
    "checkedAt": "2026-08-14T…",   // null = never checked, ≠ checked and failing
    "problem": "No TXT record found at …"
  }],
  "counts": { "verified": 0, "pending": 1, "none": 2 },
  "expectedTarget": "cname.vercel-dns.com",
  "dnsCheckedLive": false
}
```

**This route reads no DNS, and that is why it exists rather than a loop over
`/api/sites/:id/domain`.** That route reads live — right for one site, and one resolver round trip
per store on a single page load for a merchant with ten, each able to time out independently.

So **`pointsToMarkii` is absent here, not `false`.** It is a live fact and this response carries
none; a stale "not pointing" would send a merchant off to break DNS that works. `dnsCheckedLive` is
returned explicitly so no screen can infer freshness from the absence of a problem. Rows are ordered
`pending` → `verified` → `none`: the list is a worklist, and a claim awaiting DNS is the only row
anyone must act on.

### Domain actions (§22)

| Action | Permission | Risk | Notes |
|---|---|---|---|
| `domains.connect` | `cms.write` | medium | Claims the hostname and returns the records. **Connecting is not connecting traffic** — the row lands `pending` and routes nothing. **A hostname another storefront holds is accepted** (D140), with `inUseElsewhere: true`; that store keeps it until this claim is verified. Re-connecting an already-verified domain is a no-op rather than a token reset, which would take a live storefront offline. **Replacing a verified domain detaches the old one from the platform** — the row stops naming it, so nothing later could. A dry run shows the records with a placeholder token and writes nothing |
| `domains.verify` | `cms.write` | low | Re-reads DNS. **Pull, not push** — **nothing re-reads DNS on a schedule**, so this is what advances a claim. A DNS failure is *reported*, never applied: nothing ever moves a domain from `verified` back down, or a resolver blip would take a live store offline. A dry run still reads DNS — reads leave nothing behind, and refusing to look would make the proposal useless. **Finding the record takes the hostname from whichever store held it** (D140): that store goes back to its Markii address, its audit log says so (`domains.disconnect` by `domains:proved-elsewhere`), and its billing address is emailed. Neither is told who the other is. `409` if this store's claim changed while DNS was being read. On success it queues platform registration as a post-commit effect, so `platformRegistration: "queued"` means **attempted, not done** — re-read the domain endpoint for the outcome |
| `domains.disconnect` | `cms.write` | **high** | Nothing errors; traffic simply stops arriving and every inbound link, search result, and agent citation on that domain breaks at once. `stoppedServing` distinguishes a live removal from an abandoned claim. Also detaches from the platform — a hostname left attached blocks the merchant from using it anywhere else |

None requires MFA step-up. Step-up guards money and access (D40), and taking over a hostname
already requires control of its DNS — a second factor here would add a prompt without adding a
barrier, and a prompt that fires on routine work is one people learn to click through.

**Verified end to end** — `tests/integration/domains.test.ts` (13 tests): the by-name refusal on
both site routes with the row asserted unchanged in the database, a real DNS lookup that finds
nothing and leaves the status alone, a verified domain that survives that same failed lookup, two
orgs holding pending claims on one hostname, a verified one changing hands (D140), and a `23505` raised
by Postgres when a second row tries to verify the same host.

### `DELETE /api/sites/:idOrSlug`
Deletes the store and everything in it: products, categories, customers, memberships, blog posts, form
messages, licence keys, pages and traffic. → `{ "deleted": true, "id": 1 }`

**A person with a fresh second factor only (2026-12-25, D65).** `403 MFA_REQUIRED` with step-up details for a
signed-in session, `403 HUMAN_APPROVAL_REQUIRED` for an API token.

**Its orders are kept in the database but leave the dashboard**: their store reference is nulled, and every
order route finds orders through their store, so they can no longer be listed, opened or refunded. Export
them first.

**Ask what would be lost before confirming** — a dry run changes nothing and works for a token too:
`POST /api/actions/sites.delete?dryRun=1` with `{ "siteId": 1 }` → `result.removed`:
`{ products, customers, orders, blogPosts, formSubmissions, soldLicenceKeys, renewingMemberships }`.

**Recurring memberships are cancelled at Stripe first**, and the delete is refused (`409`,
`renewal_not_stopped`) if Stripe cannot confirm (§18.9).

**Also detaches a verified custom domain from the hosting platform.** The row that named the
hostname is gone after this, so nothing later could ever release it — it would stay bound to
Markii's Vercel project, consuming its allowance and blocking the merchant from using that hostname
anywhere else. Detach runs *after* the delete succeeds, and a failure is logged rather than thrown:
the deletion really did happen, and reporting it as failed would be worse than a stranded domain.

**Three paths drop a verified domain and all three detach it** — `domains.disconnect`,
`domains.connect` replacing one, and this. That set is the invariant worth re-checking if a fourth
is ever added. (`domains.verify` taking a domain from another store is not one: the hostname stays in use, for its new store.)

### `GET /api/sites/:idOrSlug/summary`
Cards for the website slug page. `traffic.total` and `byDay` cover the last 13 months (D77):

```json
{
  "traffic": { "total": 400, "last7d": 120, "byDay": [ ... ] },
  "purchases": { "count": 12, "last7d": 5 },   // completed orders, without x402's
  "sales": [SalesTotal, ...],                  // §7
  "testOrderCount": 4
}
```

### `POST /api/sites/:idOrSlug/deploy`
Marks the site `live` **and attaches `{slug}.{ROOT_DOMAIN}` to the hosting platform**, without which
that address fails TLS — Vercel rejects a hostname not registered to the project even though the
wildcard DNS record resolves.

→ `200`

```jsonc
{
  "status": "live",
  "storefrontUrl": "https://demo-store.markii.shop",
  "hostAttached": true,        // false = published but NOT reachable yet
  "hostProblem": null
}
```

**`hostAttached: false` is published-but-broken**, and it is reported rather than thrown: the status
write really did succeed, so failing the request would be wrong in the other direction — but
returning a `storefrontUrl` while knowing it does not answer is the fabricated success this codebase
refuses. Re-running deploy is the retry.

**Why per-slug rather than a wildcard.** A wildcard domain on Vercel needs a wildcard certificate,
which needs DNS-01 validation, which needs Vercel to serve the whole zone — and `markii.shop` carries
Microsoft 365 mail, Resend DKIM, SPF and DMARC, so that is a migration rather than a toggle.
Per-host registration gets an HTTP-01 certificate instead. **The accepted ceiling:** one project
domain per live storefront against Vercel's per-project limit — right now, wrong at a few hundred
merchants, at which point the wildcard and its DNS migration is the answer.

Registration happens on **going live**, not on create: a draft is not meant to be reachable and would
spend a slot for nothing. Paused stores keep theirs — pausing is a reversible toggle, and
re-attaching on resume would make it slow and failure-prone. A **slug change** moves the address, so
`PATCH /api/sites/:id` detaches the old host and attaches the new one; `DELETE` detaches.

Deploying does **not** attach a custom domain and never has. `storefrontUrl` here is the custom
domain only if it was already verified — an unverified claim routes nothing and must not be printed
as an address.

> **Serving a custom domain is two steps, and they fail differently.** Verifying proves the merchant
> owns the hostname, which is what makes Markii willing to route it. **Registering** attaches it to
> the Vercel project, which is what makes the request arrive at all — Vercel matches the `Host`
> header against domains registered to a project and rejects the rest at its edge, before `proxy.ts`
> runs, issuing no TLS certificate for them.
>
> Both are built. Registration runs as a **post-commit effect of `domains.verify`**, on every
> successful verify rather than only the first, so "Check DNS" is also the repair path for a
> registration that failed earlier. `domains.disconnect` detaches, or the hostname stays bound to
> Markii's project and the merchant cannot attach it anywhere else.
>
> **Ordering is a security property.** Registration happens only *after* the TXT record proves
> ownership — registering on claim would let anyone add any hostname to Markii's Vercel project,
> against its plan limit, on nothing more than a form submission.
>
> Needs `VERCEL_TOKEN` and `VERCEL_PROJECT_ID` (plus `VERCEL_TEAM_ID` for team projects). **Unset,
> a verified domain still does not serve** — and the API says exactly that
> (`platform.configured: false`) rather than reporting the domain as working.

### Previews (create-site wizard live panes)

#### `POST /api/preview`
Stateless — works for **unsaved** wizard drafts. Send the draft site + products; get back
every preview pane in one shot. Re-call on change (debounce ~500 ms).

Body:

```json
{
  "site": { "name": "Demo Store", "slug": "demo-store", "indexed": true, "themeId": "studio" },
  "categories": [{ "name": "Shirts", "slug": "shirts" }],
  "products": [{ "name": "Blue Tee", "slug": "blue-tee", "priceCents": 1999,
                 "description": "…", "categorySlug": "shirts", "stock": 10,
                 "images": ["https://…/tee.jpg"] }]
}
```

Response:

```json
{
  "html": "<!doctype html>…",          // storefront landing HTML (render in sandboxed iframe via srcdoc)
  "llmsTxt": "# Demo Store\n…",
  "agentMd": "# Agent protocol\n…",
  "sitemap": {                          // non-technical tree for the sitemap pane
    "pages": [
      { "title": "Home", "path": "/" },
      { "title": "Shirts", "path": "/c/shirts", "children": [
        { "title": "Blue Tee", "path": "/p/blue-tee" } ] }
    ]
  },
  "jsonLd": { "@type": "Product", ... } // first product's JSON-LD, for the geeky pane if wanted
}
```

#### `GET /api/sites/:idOrSlug/preview`
Same response shape, generated from the **saved** site (edit flows).

### `GET /api/template`
Placeholder data for the wizard's "autofill from template" button. Returns exactly the
`POST /api/preview` body shape (site + categories + products with real-looking demo data).
Frontend drops it into the wizard state; nothing is saved until deploy/save.

---

## 3. Categories

### `GET /api/categories`
Query: `q`, `siteId`, `parentId` (`null` for top-level only), `enabled` (`true|false`),
`page`, `limit`. → paginated **Category** list (with `productCount`, `site`, `parent`).

### `POST /api/categories`
```json
{ "siteId": 1, "name": "Shirts", "slug": "shirts", "parentId": null,
  "description": null, "imageUrl": null, "enabled": true }
```
Only `siteId` + `name` required. → `201` **Category**.

### `GET /api/categories/:idOrSlug`
→ **Category** with `site`, `parent`, `children`, `productCount`.
(If slugs collide across sites, disambiguate with `?siteId=`.)

### `PATCH /api/categories/:idOrSlug`
Any subset. Covers the whole category slug page:

- reassign to another site → `{ "siteId": 2 }` (backend moves its products too)
- make it a subcategory → `{ "parentId": 5 }`; promote → `{ "parentId": null }`
- enable/disable → `{ "enabled": false }`

`400 VALIDATION_ERROR` if `parentId` would create a cycle or crosses sites.

A changed `slug` leaves a permanent redirect from `/c/{old}` to `/c/{new}` (D145, 2026-12-27), as a product's does (§19);
`redirectOldLink: false` skips it. A move to another store leaves none.

### `DELETE /api/categories/:idOrSlug`
Products in it become uncategorized (`categoryId: null`); child categories are promoted to
top-level. → `{ "deleted": true, "id": 5 }`

### `POST /api/categories/:idOrSlug/duplicate`
Optional body: `{ "siteId": 2, "includeProducts": true }` (defaults: same site, products
duplicated too). New slug gets a `-copy` suffix. → `201` **Category** plus `notCopied`, as for a product below.
**The copy is hidden and its products are off sale** until switched on (D145, 2026-12-27).

---

## 4. Products

### `GET /api/products`
Query: `q` (name/slug/SKU), `siteId`, `categoryId`, `enabled`, `inStock` (`true` ⇒ buyable: `availableStock > 0`
or `continueSelling` — changed 2026-12-12, it read the stored counter),
`sort` (`name|priceCents|-priceCents|createdAt|-createdAt`), `page`, `limit`.
→ paginated **Product** list (includes `site` + `category` refs for the table).

**Stock on a Product (2026-12-12).** `stock` is the stored counter — what a save writes. Once a product
has variants nothing reads it: their ledger is the stock (`lib/commerce/live-stock.ts`). So every Product
also carries **`availableStock`** (what can sell now: the variants' available-to-sell summed, none below
zero, else `stock`), **`continueSelling`** (some variant sold past zero) and **`stockTrackedBy`**
(`"variants"` | `"product"`). **`PATCH` refuses a changed `stock` with `409` when `stockTrackedBy` is
`"variants"`** — it would save a number no shopper or checkout sees; the unchanged value is accepted,
so a form that saves every field keeps working. Variant stock moves with `inventory.adjust`.

**Send `stockWas` with `stock`** (D157, 2026-12-28): the number the person was looking at. If something sold or came back since, the
whole update is `409` with `details: { reason: "stock_changed", stock }`, the stock now. Without it the new number simply replaces the
old one. Leave `stock` out of an update that is not about stock.
**`taxable`** follows the same rule (2026-12-23, §18.6): the product's own until it has variants, then theirs.
**So do `requiresShipping` and `weightGrams`** (2026-12-25, D88, migration 0075). `requiresShipping` is `true`, `false`, or
**`null`: the merchant has not said**, which sells with no delivery charge and no address asked for. New variants copy both;
once there are any, `PATCH` refuses a change with `409`. An import takes them from Shopify's `requires_shipping` and `grams`.

**Counting stock is optional, and so is showing the count (2026-12-24, D61, migration 0064).** `POST` and
`PATCH` take two booleans, both on every Product:

- **`trackStock: false`** — nothing is counted, variants included. The product never sells out: no cart
  issue, no hold, no stock location needed, nothing taken out by a sale or put back by a refund, and
  `continueSelling` is `true`. `stock` keeps its number and nothing reads it. It can be changed on a product
  with variants, unlike `stock`.
- **`showStock: false`** — counted as usual, but shoppers are not told how many are left. Sold out is still
  said, and a cart asking for more than there is still answers with how many there are.

**A download or a membership starts uncounted.** `trackStock` left out of a `POST` is `false` when
`grantsTierId` is set and `stock` is not, else `true`. On an existing product, being given a tier or its first
file (`delivery.attachAsset`) turns it off **only if nobody ever put a number on it**: no stock, no stock
movements, no sales. A product that sold out keeps its count, and so does one with licence keys, which can run
out. Detaching the last file from a never-counted product turns it back on, so an undo cannot leave one on
sale that delivers nothing. Existing products were not changed by the migration.

The inventory page is this endpoint with no `siteId` filter; per-site product tabs pass `siteId`.

### `POST /api/products`
```json
{
  "siteId": 1, "name": "Blue Tee", "slug": "blue-tee",
  "categoryId": 3, "description": "Soft cotton tee",
  "priceCents": 1999, "currency": "USD",
  "sku": "TEE-BLU-M", "stock": 25,
  "images": ["https://…/tee.jpg"],
  "enabled": true,
  "suggestedProductIds": [7, 9],
  "addOns": [{ "productId": 11, "mandatory": false }]
}
```
Only `siteId`, `name`, `priceCents` required. → `201` **Product**. Without `currency` it is the store's main one, not USD
(D126).

**`suggestedProductIds` and `addOns` name products of the same store**, and an add-on, required or not, is priced in the
product's own currency (D124, D128): `400` otherwise, on `PATCH` too, with the reason and `details.addOnCurrency[{ productId,
currency }]`. A new `currency` is checked against the add-ons a product already has, and is refused with `409` while a product
in another currency lists this one as an add-on. The message is the same for a product that is somebody else's and one
that does not exist. Ids saved before this was checked of another store may be sent back, and are never shown or sold. One in another currency may not: a
`PATCH` that sends `addOns` or changes `currency` is refused until it is gone.

### `GET /api/products/:idOrSlug`
→ **Product** with `site`, `category`, expanded `suggestedProducts`, and expanded add-on
products (with `currency`, `enabled` and `requiresTierId`; `product: null` for one not in this store), and `licenceKeys: { available, total, takenBack, owed }` — counts
only; `total` 0 means the product sells no keys (2026-12-18). (`?siteId=` to disambiguate slug collisions.)

### `PATCH /api/products/:idOrSlug`
Any subset — reassign category/site (`{ "categoryId": 4 }`, `{ "siteId": 2 }`), toggle
(`{ "enabled": false }`), stock/price edits, replace `images`, `suggestedProductIds`,
`addOns` (arrays are replaced wholesale, not merged). → `200` **Product**.

**`compareAtMinor` is what the product cost before its sale** (D164, 2026-12-28; migration 0089, applied), or null. It counts only
while it is above the price, which `regularPriceOf` (`@markii/renderer/money`) decides everywhere. `POST` takes it too. A
product with variants has one per variant (`catalog.updateVariant`), and `PATCH` answers `409` to it there.

Reassigning `siteId` clears `categoryId` unless a valid `categoryId` on the target site is
sent in the same request, and empties `suggestedProductIds` and `addOns` the same way (D124).

### `DELETE /api/products/:idOrSlug`
Also removes it from other products' `suggestedProductIds`/`addOns`. → `{ "deleted": true, "id": 11 }`

**`409 CONFLICT`, `details.reason: "licence_keys_sold"`, once it has sold a licence key** (2026-12-25, D65):
the buyer's key would be deleted too. Set `enabled: false` instead. A key a refund took back does not count. **`"licence_keys_owed"`**
while a customer still waits for one (D97).

### `POST /api/products/:idOrSlug/duplicate`
Optional body: `{ "siteId": 2, "categoryId": 8 }`. Slug gets a `-copy` suffix. → `201` **Product** plus `notCopied`.

**The copy is whole, and off sale** (D145, 2026-12-27; it was on sale at once, with its options, files and membership
settings missing). It has the options and variants on offer with their stock, the attached files and the download, tax,
shipping, stock and membership settings. SKUs and barcodes are cleared, since each belongs to one item. `notCopied` lists
what the original has and the copy does not: `licence_keys` always (a key is sold once), and in another store also
`membership`, `related_products` (suggestions and add-ons) and `files` that belong to the first store. Translations and
hand-picked collections do not carry over.

### `POST /api/uploads`
Image upload for the product form, the blog and the brand agent's chat. Needs `catalog.write` **or**
`cms.write` (both upload routes, since 2026-12-30: a developer edits the design and has only the second). `multipart/form-data` with field `file` (png/jpg/webp,
max **4 MB** here, because Vercel refuses a request body over 4.5 MB before this code runs).
→ `201` `{ "url": "https://…" }` — put that URL into `images`.
Stored in the **public Vercel Blob store** (D62; Supabase Storage until 2026-12-24). An unconfigured
deployment returns `503 CONFIGURATION_REQUIRED` rather than a URL that will not resolve. Treat the
returned `url` as **opaque**. Images are public by design: they appear in storefront HTML and JSON-LD,
so a signed URL would expire out of a cached page. Files a merchant *sells* go to the private store
instead (§18.8). (External image URLs can also be used directly without uploading.)

### `POST /api/uploads/direct`
For a photo over 4 MB, up to the **5 MB** photo limit. `{ contentType, sizeBytes }` → `201`
`{ uploadUrl, method: "PUT", headers, url }`: send the file to `uploadUrl`, then use `url`, which names
nothing until that succeeds. The link lasts ten minutes and takes nothing larger than `sizeBytes`.
`uploadProductImage` (`lib/api/uploads.ts`) picks between the two routes.

**Every upload limit is in `lib/upload-limits.ts`** and is stated beside the control that uploads: photo
5 MB, file to sell 5 GB, theme file 40 MB, CSV 4 MB. The server enforces the same constants.
Superseded by `/api/media` (§19) once the media library lands.

---

## 5. Import (CSV / scrape popup)

Two-phase: **parse** (nothing saved) → user allocates in the UI → **commit**.

### `POST /api/import`
Either:
- `multipart/form-data` with `file` (CSV; header row required — recognized columns:
  `name, slug, description, price, compare_at_price, currency, sku, stock, category, image_url, brand, barcode, condition` —
  `image_url` may be `|`-separated for multiple; since 2026-12-28 `regular_price`, `vendor`, `manufacturer`, `gtin`,
  `ean`, `upc`, `isbn` and `variant_barcode` are read as those columns too), **or**
- JSON `{ "url": "https://some-shop.com" }` — backend tries Shopify `/products.json`,
  then WooCommerce Store API, then sitemap/JSON-LD scrape.

Response (`200`, even with partial failures):

```json
{
  "source": "shopify",
  "imported": [
    { "tempId": "imp_1", "name": "Blue Tee", "slug": "blue-tee",
      "priceCents": 1999, "currency": "EUR", "sku": null, "stock": 0, "stockKnown": false,
      "description": "Plain text…", "images": ["https://…"], "categoryName": "Shirts",
      "brand": "Acme", "condition": "new",
      "options": [ { "name": "Size", "values": ["S", "M"] } ],
      "variants": [ { "title": "S", "optionValues": { "Size": "S" }, "priceCents": 1999,
                      "compareAtCents": null, "sku": "TEE-S", "barcode": "4006381333931" } ] }
  ],
  "categories": [ { "tempId": "cat_1", "name": "Shirts" } ],
  "failed": [ { "row": 7, "reason": "price is not a number, or has fractions of a cent" },
              { "name": "Odd Bowl", "reason": "\"YENS\" is not a currency code" } ],
  "warnings": [ { "code": "STOCK_UNKNOWN", "message": "12 products came without a stock count…",
                  "tempIds": ["imp_1", "…"] } ]
}
```

`422 IMPORT_FAILED` only if **nothing** could be parsed (bad CSV / unreachable URL /
unrecognized platform) — message explains why. Scrape URLs are SSRF-filtered: `localhost`,
`*.local`/`*.internal`, cloud-metadata hosts, and any hostname resolving to a private or
link-local address, IPv4 ones written as IPv6 included (D124), are rejected with `400 VALIDATION_ERROR`. **Redirects are followed by hand
and every hop is re-checked** (since 2026-10-22) — previously a public host could `302` the
importer into private space. **The address is checked again as the connection is made** (D127), so a domain that answers
differently the second time gets nowhere.

**What the importer will not invent** (2026-10-22 — each of these used to be guessed):

- **Stock.** A source that publishes no quantity is staged at `stock: 0` with `stockKnown: false`
  and a `STOCK_UNKNOWN` warning — never a made-up 10. Shopify's public feed rarely carries
  quantities; WooCommerce's carries one only when stock is low; "out of stock" is a known 0.
- **Currency.** Shopify's currency is read from `/meta.json` (then `/cart.js`); if neither says,
  the import refuses rather than labelling prices USD. WooCommerce gives it per product; JSON-LD
  must state `priceCurrency` or the product is refused. A CSV with no `currency` column uses the
  **organization's** currency and says so (`CURRENCY_ASSUMED`).
- **Any three-letter currency is accepted**, JPY and KWD included (2026-10-29). Until then
  anything whose minor unit was not cents was refused, because `priceCents` was displayed ÷100 but
  charged as the currency's own minor unit (D49); display now reads the exponent too. `USDC` is not
  a pricing currency (no product schema accepts four letters) — x402 *settles* in it.
- **Prices** are parsed as decimal strings into integers of the **currency's own minor unit** —
  `"1,500"` JPY is 1500, `"19.99"` USD is 1999 — with no float arithmetic, and a price more precise
  than the currency allows (`19.995` USD, `1500.5` JPY) is refused rather than rounded. So is one that could be two amounts: `50.000` may be fifty or
  fifty thousand (D137). `1.299,00`, `1 299,00` and `1,299` are read. A
  WooCommerce store whose configured decimals differ from ISO (yen shown with two) is converted
  exactly or refused.
- **Catalogue size.** Shopify and WooCommerce are paged up to **1,000 products**
  (`MAX_IMPORT_PRODUCTS`); past that a `TRUNCATED` warning says so. It used to read one page (250 /
  100) and stop silently. CSV has no cap.
- **Variants.** Shopify products keep every variant (`options` + `variants`: price, compare-at,
  SKU). **WooCommerce variations are imported too** (2026-10-23): the Store API lists a variable
  product's variation ids but not their prices, so each variation is read from
  `/wp-json/wc/store/v1/products/{id}`, six at a time, up to **500 per import**
  (`MAX_VARIATION_FETCHES`), whole products only. Options come from the parent's attribute terms.
  **All or nothing per product**: a variation that cannot be read, a WooCommerce "any" value (no
  single cell in an option grid) or a variation in another currency brings the product in as its
  base, named in a `VARIANTS_NOT_IMPORTED` warning.
- **Brand, barcode, condition and regular price** (D163, D164, 2026-12-28) are absent when the source does not say. Brand is Shopify's
  vendor, WooCommerce's brand, or the page's structured data. A barcode is kept only when its check digit is right: on the
  item as `gtin`, or on each variant as `barcode`. A regular price is kept only when it is above the price. Shopify leaves
  barcodes out of its product list, so each product is asked for them: up to 500, for a minute at most. A CSV
  `condition` other than new, refurbished or used fails its row.
- **Provenance.** Every staged item carries `source`, `sourceId` (the platform's own product id —
  Shopify and WooCommerce only) and `sourceUrl` (its page there). The commit stores them on the
  product.
- **Descriptions** are converted from HTML to plain text with paragraph breaks and decoded
  entities.

Warning codes: `STOCK_UNKNOWN`, `TRUNCATED`, `VARIANTS_NOT_IMPORTED`, `IMAGES_TRUNCATED` (more than
20 images), `CURRENCY_ASSUMED`, `BARCODES_SKIPPED` (one that was not a barcode number, or that the store would not give). `message` is merchant-facing copy; render it verbatim.

### `POST /api/import/commit`
The allocation step. Frontend sends where each staged item should land (drag-and-drop /
duplicate resolves to entries here — the same `tempId` may appear multiple times with
different `siteId`s to duplicate it into several sites):

```json
{
  "items": [ ...the "imported" array from /api/import (edited/pruned by the user)... ],
  "categories": [ ...the "categories" array... ],
  "allocations": [
    { "tempId": "imp_1", "siteId": 1, "categoryTempId": "cat_1" },
    { "tempId": "imp_1", "siteId": 2 },
    { "tempId": "cat_1", "siteId": 1, "parentCategoryId": 4 }
  ]
}
```

If an item names a `categoryTempId` that wasn't allocated to that item's `siteId`, the
category is created on the target site automatically (reusing one there with the same name, D125) rather than rejecting the item — so you don't have to allocate every staged
category to every site its products land on.

`importId` (a UUID, optional) names the import. **The change history has one entry per import** (D156, 2026-12-27): action
`catalog.import`, with `productsImported` and `categoriesImported` per store, `importedFrom` and `importProblems`. Send the same
`importId` with every batch, within a day, and they share one entry; without it each request is an entry of its own. The caller's
own batches only: another person's never join it. It is not a registry action, so it cannot be invoked or undone.

→ `201`

```json
{ "createdProducts": [ Product, ... ], "createdCategories": [ Category, ... ],
  "failed": [ { "tempId": "imp_3", "reason": "duplicate slug on site 1" } ],
  "photos": { "copied": 41,
              "notCopied": [ { "tempId": "imp_7", "productId": 88, "productName": "Oak Shelf",
                               "url": "https://old-shop.com/shelf.gif",
                               "reason": "it is not a PNG, JPG or WebP image" } ] },
  "extraVariants": [ { "tempId": "imp_1", "count": 2 } ],
  "warnings": [ { "code": "EXTRA_VARIANTS", "message": "2 option combination(s) did not exist…",
                  "tempIds": ["imp_1"] },
                { "code": "PHOTOS_NOT_COPIED", "message": "1 photo could not be copied to Markii…",
                  "tempIds": ["imp_7"] } ] }
```

**Photos are copied into Markii's storage** (2026-12-22, `lib/import-photos.ts`). Until then a
product kept the source store's image addresses, so closing that store broke every photo. Once the
products exist, each address outside the org's own storage is fetched through the importer's
SSRF-checked fetch and stored at `{orgId}/product-photos/{sha256}.{ext}`; the returned products
already carry the new addresses.

- **A photo never fails an import.** One that cannot be copied keeps its original address and is
  listed in `photos.notCopied` with a merchant-facing `reason`. Causes: over 5 MB, not a PNG, JPG or
  WebP (judged on the bytes, not the label), unreachable or private address, storage not configured,
  or out of time. Shopify images are asked for at 2,048 px wide, so a huge original still fits.
- **Send a large import in batches.** A request stops starting new photos after 4 minutes and reports
  the rest. `commitImport` in `lib/api/import.ts` sends 20 products or 60 photos at a time and adds
  the results together; an API client with a big catalog should do the same.
- Public images do not count toward the plan's storage allowance (G5), so neither do these.

An allocation may name an existing **`categoryId`** on its site instead of a `categoryTempId`
(the wizard uses this for the categories it has just created).

**Variants are built through the registry**: an item with `options` and `variants` gets them from
one `catalog.setProductOptions` invocation as the person committing — audited, permission- and
standing-checked — using that action's `initialValues` (2026-10-22) to set each variant's price,
compare-at price, SKU and, where the source publishes one, stock (`variants[].stock`, D104) in the same call. The option matrix is the full grid, so combinations the
source never sold are created with no stock and reported as `EXTRA_VARIANTS`. If the variant step is
refused, the product still exists and `failed` says *"the product was created, but its variants were
not: …"*. The product row itself is still a direct insert, as `POST /api/products` is — product
creation has never been a registry action. An item whose `currency` is not three upper-case letters
is refused here too.

**Provenance and re-import** (migration 0044, 2026-10-23). The commit writes `products.import_source`,
`import_source_id`, `import_source_url` (http(s) only) and `imported_at`; **no other route accepts
them**, so an edit cannot make a product look imported. They come back on every `Product` as
`importSource`, `importSourceId`, `importSourceUrl`, `importedAt` — all null for a product made in
Markii. An item whose `source` + `sourceId` already exists on the target site is refused with
*"already imported on site N as "…" (#id)"* — so re-running an import skips what it brought in even
when the source renamed the product (the slug check alone would have duplicated it). **Migration
0045 makes it a guarantee** (`products_import_source_uq`, unique per site + source + source id):
two commits of one import racing each other both pass the lookup, and the loser is reported in
`failed` (*"already imported, or slug … taken, … by a concurrent import"*) instead of duplicating
the product or answering `500`.

---

## 6. Analytics

**Page views are kept for 13 months** (D77, 2026-12-25, `lib/retention.ts`), so a month can be compared with the same one
last year. An earlier `from` is accepted and answers with what is kept.

### `GET /api/analytics/overview`
Query: `q` (site name filter), `from`, `to` (default: last 28 days).

```json
{
  "total": 1240,
  "byDay": [{ "date": "2026-07-18", "count": 40 }],
  "byAgent": [{ "agentName": "Claude", "count": 210 }],
  "sites": [
    { "siteId": 1, "siteName": "Demo Store", "siteSlug": "demo-store",
      "total": 400, "last7d": 120, "topAgent": "Claude" }
  ]
}
```

### `GET /api/analytics/sites/:idOrSlug`
Query: `q` (product name filter), `from`, `to`, `page`, `limit` (paginates `products`).

```json
{
  "site": { "id": 1, "name": "Demo Store", "slug": "demo-store" },
  "total": 400,
  "byDay": [{ "date": "2026-07-18", "count": 12 }],
  "byAgent": [{ "agentName": "Claude", "count": 300 }],
  "products": {
    "items": [
      { "productId": 9, "name": "Blue Tee", "slug": "blue-tee", "views": 120,
        "agents": [{ "agentName": "Claude", "views": 90 }] }
    ],
    "total": 14, "page": 1, "limit": 20
  }
}
```

---

## 7. Finances

**What a merchant has sold is one shape everywhere** (D83, 2026-12-25, `lib/commerce/sales.ts`), on Overview (§1), a store's
summary (§2) and both endpoints below:

```json
{ "sales": [ { "currency": "USD", "orderCount": 11, "grossMinor": 23500, "refundedMinor": 4000, "netMinor": 19500 } ],
  "orderCount": 11, "testOrderCount": 41 }
```

- **One amount per currency.** Never add them: two currencies have no sum.
- **`netMinor` is after refunds**, and is the figure to show.
- **`testOrderCount` is completed x402 orders, and their amounts are nowhere.** x402 settles on a test network, so nobody
  received that money. Say how many were left out (`testOrdersNote`).
- **Not in these figures**: membership renewals, which make no order, and lost disputes, which are not taken off. Refunds made
  in Stripe are taken off once the merchant records them (§18.7).

This replaced `totalBalanceCents`, `x402BalanceCents`, `fiatBalanceCents` and `balance`, which added every currency together and
counted test money and refunded money as earned.

### `GET /api/finances/overview`
Query: `q` (site name), `from`, `to`.

```json
{
  "sales": [SalesTotal, ...], "orderCount": 87, "testOrderCount": 4,
  "sites": [
    { "siteId": 1, "siteName": "Demo Store", "siteSlug": "demo-store",
      "sales": [SalesTotal, ...], "orderCount": 40, "testOrderCount": 4, "pendingCount": 2 }
  ]
}
```

### `GET /api/finances/sites/:idOrSlug`
Query: `status` (`pending|success|cancel|failed`), `q` (product name / tx hash),
`from`, `to`, `page`, `limit`.

```json
{
  "site": { "id": 1, "name": "Demo Store", "slug": "demo-store" },
  "sales": [SalesTotal, ...], "orderCount": 40, "testOrderCount": 4,   // follow from and to, not status or q
  "transactions": { "items": [ Order, ... ], "total": 40, "page": 1, "limit": 20 }
}
```

Each **Order** includes the `agent` object — the transaction-detail popup needs no extra
call, but `GET /api/orders/:id` exists if you want one.

### `GET /api/finances/sites/:idOrSlug/export`
Same filters as above. → `text/csv` download
(`Content-Disposition: attachment; filename="demo-store-transactions.csv"`).
Columns: `id,date,product,quantity,amount,currency,provider,status,tx_hash,agent,refunded`. Newest first. `product` and
`quantity` cover the whole order, and `amount` is before `refunded` comes off (2026-12-26, D123).

**Over 10,000 rows it answers `400`**, like `GET /api/orders/export` (§13), and for the same reason. Until
2026-12-25 it stopped at 1,000 rows without saying so.

### `GET /api/orders/:id`
→ single **Order**.

---

## 8. Integrations

> ### Payment rails split from catalog feeds (2026-08-08)
>
> `GET /api/payments` returns the rails a store can take money on. `GET /api/integrations` returns
> the rest. They were one endpoint and one action until the split, which meant connecting a Google
> product feed required `billing.write` **and** a step-up MFA challenge — rules sized for the x402
> wallet address sharing the code path.
>
> | | Action | Permission | Risk | Step-up |
> |---|---|---|---|---|
> | Rails (`x402`, `stripe`) | `payments.connectRail` · `disconnectRail` | `billing.write` | `high` | **yes** |
> | Feeds (`google`) | `integrations.connect` · `disconnect` · `syncProducts` | `catalog.write` | `medium` | no |
>
> `PUT`/`DELETE /api/integrations/:provider` still works and **dispatches by provider class**, so
> existing callers are unaffected — but the authority applied now differs by what the provider can
> cost. Step-up matters only while it stays rare: a prompt that fires on routine catalog work is one
> people learn to click through, and that habit carries to the prompt guarding a payout address.
>
> **x402 is on hold** (D87, 2026-12-25). Its rail carries `onHold: true` and `canAcceptPayments: false`; `payments.connectRail` and switching
> `paymentProviders.x402` on answer `409`; `POST /_sites/{slug}/api/checkout` answers `403`, and a checkout session on that rail `409`.
> `agent.md`, the cart and the read API leave it out. Disconnecting a wallet still works. What is written about x402 elsewhere in this
> file describes how it works when it is on, which is only in tests.
>
> **`GET /api/payments` reports no balance or payout figures, deliberately.** Markii never holds
> merchant funds (D4): they sit in the merchant's Stripe account, their own or the one Markii opened
> (D56), and Stripe is the source of truth — restating it would publish a number Markii does not own and cannot keep in step. x402
> has no balance concept at all. `balances` is `null` with a note; what Markii *is* authoritative for
> (orders, net sales, refunds across every rail, the threshold meter) is §13 and §17.

### `GET /api/integrations`

```json
{
  "x402": { "status": "connected", "walletAddress": "0xabc…", "network": "base-sepolia" },
  "google": { "status": "not_connected", "merchantId": null, "country": null, "lastSyncAt": null },
  "stripe": { "status": "not_connected", "accountId": null }
}
```
`status`: `"connected" | "not_connected" | "error"`, with a `"message"` when there is something to say.

### `PUT /api/integrations/x402`
`{ "walletAddress": "0x…" }` — default receiving wallet for new sites. → `200` status object.

### `PUT /api/integrations/google`
`{ "merchantId": "123456", "serviceAccountJson"?: "{…}", "country"?: "US", "developerEmail"?: "…" }` → `200` status object.
Google is asked before anything is saved, so `connected` means it accepted the key.

- `serviceAccountJson` may be left out to keep the stored key. **Only a `service_account` key is accepted, and only its
  `client_email` and `private_key` are kept or used**: Google's auth library acts on other credential types by reading a
  file on this server and sending it to an address in the same JSON.
- `country` is where the products are sold; the organization's own when left out.
- `developerEmail`: Google requires each Google Cloud project to be registered once with the Merchant Center account. If
  it is not, the answer is `400` with `details.reason: "google_not_registered"`; send the email to register it. Google
  may take five minutes, and `message` says so.

### `POST /api/integrations/google/sync` — send one page of products to Google (D67)

Delegates to `integrations.syncProducts`. `{ "cursor"?: 1234 }` →
`{ synced, failed, skipped: [{ reason, count }], problems: [{ productId, name, message }], stopped, total, nextCursor }`.
**Call again with `nextCursor` until it is null.** Up to 200 products of every live store per page. `stopped` is why Google
refused the run (its rate limit, a revoked key); `nextCursor` is then where to go on from, once that is fixed. `skipped`
counts products left out on purpose: no photo, no price, members-only, renewing memberships. `lastSyncAt` moves only when
a run reaches the end. Each product is sent with an expiry 14 days on.

**After a first sync by a person, the daily job sends everything again** (D69, §25), so a price or stock change reaches
Google within about a day and a deleted product leaves within two weeks. If it stops for a reason that will not clear up by
itself, `message` says so. Connecting alone sends nothing.

Uses Google's **Merchant API v1** (`lib/google-merchant/`); the Content API it replaced was retired on 2026-08-18. Each
product goes in its store's own language and currency.

### `PUT /api/integrations/stripe` — ⛔ refuses, by design

**Returns 400 for any body.** This endpoint used to accept `{ "secretKey": "sk_…" }` and store it
in `integrations.config` as plaintext; migration `0024` purges any key it wrote and marks those
rows `not_connected`. A live `sk_` grants full control of a merchant's account — charges, refunds,
payouts, customer PII, deletion — and holding one for every merchant makes a single database
compromise equal to full financial control of the platform.

Stripe is connected through **Connect Standard OAuth** (`docs/DECISIONS.md` §D4): the merchant
authorizes Markii and keeps their own Stripe account, rates, dashboard, and payouts. Markii stores
a revocable connection and `stripe_account_id`, **never a merchant secret key**, and charges are
created with `Stripe-Account`.

**Connection state is kept current by webhooks, not by polling.** `account.updated` writes
`chargesEnabled`, `payoutsEnabled`, and Stripe's outstanding `requirements.currently_due`;
`account.application.deauthorized` turns the card rail off the moment a merchant revokes access
from their own dashboard — which under Standard they can do at any time without telling Markii.
Both are ✅ LIVE (§17).

**The merchant is emailed when that takes card payments away or gives them back** (D139, 2026-12-27), with what Stripe still
needs, and when access is revoked in Stripe (D138), with how many memberships still renew there. At most ten a day per organization.

Markii takes **only its sales fee**, as `application_fee_amount` on a card sale above the merchant's
threshold (§17 *The sales fee*, D59). The rest settles to the merchant's own account. Credentials are
write-only — never echoed by `GET /api/integrations`, never logged, never placed in a prompt.
Status returns `{ status, mode: "connect_standard" | "managed", accountId, chargesEnabled,
payoutsEnabled, connectedAt, requirementsDue[], managed }` (`managed`: see Markii Payments below). **`chargesEnabled` is the gate for offering the card rail** —
connected is not the same as able to take money, and a storefront that offers card checkout while
Stripe is still verifying fails the shopper after stock was already held for them.

### `GET /api/integrations/stripe/connect` — ✅ LIVE

Starts Connect Standard OAuth. → `{ url, mode: "connect_standard", note }`. Returns the URL rather
than redirecting, so the dashboard can say what is about to happen before sending the merchant to
Stripe. `503 CONFIGURATION_REQUIRED` when `STRIPE_CONNECT_CLIENT_ID` is unset.

Mints a one-time `state` stored against the org.

### `GET /api/integrations/stripe/callback` — ✅ LIVE

Where Stripe returns. Exchanges the code for `stripe_user_id` (`acct_…`), reads the account once so
the merchant sees a truthful state immediately, stores `accountId` / `chargesEnabled` /
`payoutsEnabled` / `requirementsDue` / `connectedAt`, and redirects to
`/dashboard/payments?stripe=connected`.

**The `state` check is the security of this endpoint.** Without it, anyone who gets a signed-in
merchant to load this URL with their own `code` attaches *their* Stripe account to *that
merchant's* org — and every card payment the store takes afterwards settles into the attacker's
account. State must match the one minted for the org, must be within 30 minutes, and is consumed on
use so a replayed callback cannot re-attach.

**The OAuth access token is deliberately not stored.** Under Standard, Markii acts with its own
platform key plus `Stripe-Account`; the token has no additional use here, and an unused stored
credential is pure liability.

### Markii Payments — the account Markii opens (D56)

Built 2026-12-18; migration 0060 is applied. Run against Stripe in test mode
(`tests/integration/managed-payments.test.ts`): opening the account, its embedded screens, and a
refund on the original account after a move. **Not yet seen:** an account that has finished Stripe's
verification, or a payment taken on one.

For a merchant who does not want to bring a Stripe account. Markii opens one through Connect with
`controller` set so that Stripe bills its own fee to the merchant and **Stripe carries negative
balances**. Payments run through the same direct-charge code as an OAuth account, with the same sales
fee. All three actions are `billing.write`, `high`, step-up and org-wide.

| Action (`POST /api/actions/:id`) | Does |
|---|---|
| `payments.openManagedAccount` `{ country }` | Opens the account, or re-reads the one already open. Becomes the active account **only if no Stripe account is connected**. → the Stripe status object |
| `payments.useManagedAccount` `{}` | Moves new payments to it. `409` with `requirementsDue` until Stripe enables charges |
| `payments.openManagedSession` `{}` | → `{ clientSecret, publishableKey }` for Stripe's embedded screens. The secret is redacted from the audit row. **Works while the account is held over a Markii bill** (`openOnBillingHold`), so payouts and disputes stay reachable; a suspended account is still refused |

`managed` on the Stripe status is `{ accountId, country, active, chargesEnabled, payoutsEnabled,
requirementsDue[] }`, or `null` if none was ever opened. It **survives a disconnect and a move to the
merchant's own account**, because their balance may be in it. To move back to their own account,
start OAuth as usual.

**Each payment remembers its account** (`stripe_account_id` on `checkout_sessions`, `orders` and
`customer_memberships`). Refunds, tax records and renewals use that account, not whichever is
connected now. Changing accounts clears the shopper Customer ids, which exist only on the account being
left; a membership's recurring Price is looked up on the account being charged.

Refunds are switched off in Stripe's embedded screens: one issued there would skip stock, memberships
and the sales meter. Disputes are answered there.

### `DELETE /api/integrations/:provider`
Disconnect. → `{ "status": "not_connected" }`. The account Markii opened stays listed under `managed`.

**Memberships that renew on the merchant's own Stripe account go on renewing** unless `?renewals=end` (or `renewals: "end"` on
`payments.disconnectRail`; default `keep`) (D138, 2026-12-27). The answer has `renewingMembers` (still renewing) and
`renewalsEnded`; the Stripe rail on `GET /api/payments` carries `renewingMembers` before and after. Ending keeps each member's
access until the date they have paid for. If Stripe does not confirm every one, it answers `409` and stays connected.

---

## 9. Readiness & catalog health ✅ LIVE

Powers the Overview score card and `/dashboard/health`.

**Rule-based and deterministic — no model inference, ever.** Every point comes from a named rule in
`lib/readiness/rules.ts` over the merchant's real catalog, so a score can be explained issue by
issue. `docs/PRICING.md` §"Margin check" also makes it a cost constraint: per-product inference on
every plan would exceed every other infrastructure line combined.

**Issues are recomputed on every request, never stored.** A stored issue is a claim that goes stale
the moment someone edits a product — a merchant who has just written a description should see the
issue vanish, not wait for a job. Only what the *merchant decided* persists
(`readiness_issue_states`), keyed by an issue id derived deterministically from the rule and its
subject. That determinism is what makes a dismissal survive tomorrow's recomputation.

**Readiness never makes a network call.** Every fact behind a rule is a database read, so a slow or
unreachable third party cannot make the whole score fail or hang the health page. That is why the
Stripe Tax rule (§18.6) checks only whether the merchant has *connected* Stripe — whether Stripe
Tax is activated on their account, and whether they hold any registration, need a live Stripe call
and are reported on `GET /api/settings/tax` instead, which is the screen a merchant is already
looking at when they configure tax.

**A rule may only raise something the merchant can act on.** Markii's own missing credentials are
*ours*: a store set to Stripe Tax in an environment with no `STRIPE_SECRET_KEY` raises nothing,
because "connect Stripe" is a task with no completion there. Same reasoning keeps a missing email
provider off the list while an unverified sending domain stays on it.

**A rule may only check a field this platform actually offers.** The unbuilt part of §11
(`useCases`, `faqs`, `machineSummary`, dimensions, compatibility) does not exist, so nothing scores
a merchant on it — marking someone down for a field they have no way to
fill would be a fabricated criticism. Those groups appear in `notMeasured`, with the reason.

**Scoring is per subject, then averaged.** Each product and each store starts at 100 and loses
points for its *own* open issues (critical 20, warning 5, opportunity 1); a component is the mean
across the subjects it covers, and the overall score is the weighted mean of components, rounded
once at the end. The obvious alternative — one running penalty per component — floors at zero and
then stops moving, so a merchant with fifty products missing descriptions would see the same score
after fixing forty-five of them. `checkout`, `policies`, and `protocol_coverage` are scored over
stores, not products, so healthy products cannot drown out a store that cannot take payment.

### Entities

```ts
// AgentReadinessReport
{
  scope: "organization" | "site" | "product",
  scopeId: number | null,          // null for organization
  score: number,                   // 0–100
  grade: "critical" | "needs_work" | "good" | "excellent",
  trend: { delta: number, since: string } | null,
  components: [                    // always these five keys, in this order
    { key: "product_data" | "inventory" | "policies" | "checkout" | "protocol_coverage",
      label: "Product data", score: 72, weight: 0.3,
      issueCounts: { critical: 2, warning: 5, opportunity: 3 } }
  ],
  counts: { critical: 4, warning: 11, opportunity: 6 },
  computedAt: string
}

// ReadinessIssue
{
  id: string,
  severity: "critical" | "warning" | "opportunity",
  component: "product_data" | "inventory" | "policies" | "checkout" | "protocol_coverage",
  code: string,                    // "MISSING_DESCRIPTION", "NO_SHIPPING_POLICY", …
  title: string,
  status: "open" | "resolved" | "dismissed" | "assigned",
  scope: { siteId: number | null, productId: number | null, categoryId: number | null,
           channelId: string | null },
  affectedFields: string[],        // ["description", "gtin"]
  evidence: { field: string, current: string | null, expected: string }[],
  recommendation: string,
  expectedImpact: string,          // plain-language, e.g. "Improves retrieval by ChatGPT/ACP"
  assignedTo: string | null,
  detectedAt: string,
  updatedAt: string
}
```

### `GET /api/readiness/overview`
Query: `siteId`, `productId`, `environment`. → **AgentReadinessReport**.

### `GET /api/readiness/issues`
Query: `severity`, `status`, `siteId`, `productId`, `categoryId`, `channelId`, `component`,
`q`, `page`, `limit`, `sort` (`-severity|detectedAt`).
→ paginated **ReadinessIssue** plus `"counts": { critical, warning, opportunity }`.

### `GET /api/readiness/issues/:id`
→ single **ReadinessIssue** (drawer payload: evidence, affected fields, recommendation, impact).

A 404 here means the issue **is not currently present**, which usually means it was fixed — the
response says so rather than implying a missing row.

### `readiness.updateIssues` — bulk triage (action, §22)
The health table's bulk actions. Invoked as `POST /api/actions/readiness.updateIssues`, not a
route of its own: no route handler mutates state outside the registry (§22 rule 1).

```json
{ "ids": ["iss_1", "iss_2"], "action": "resolve" | "dismiss" | "assign" | "reopen",
  "assignee": "user_1", "note": "why" }
```

→ `{ "updated": 2, "status": "dismissed", "issueIds": [...], "catalogChanged": false }`

`catalogChanged` is always `false` and is stated so no surface can imply a fix happened. **Resolving
is not fixing** — it records "handled outside the rule's view" and stops the issue counting;
`reopen` reverses it and clears the assignee. Fixing the product makes the issue disappear on its
own, with no action needed. `assign` requires a staff member of the *same* org, so an issue cannot
be assigned to a user id from another tenant.

Ids are **not** validated against the current issue set: a merchant may dismiss something about to
reappear, and a row whose issue no longer exists is inert until it comes back.

### `GET /api/readiness/issues/export`
Same filters as the list. → `text/csv`.

### `GET /api/readiness/history`
Query: `scope`, `scopeId`, `from`, `to`.
→ `{ "points": [{ "date": "2026-07-18", "score": 68, "components": { … } }] }`

### `GET /api/readiness/products` — completeness matrix (FR-CM-01)
Query: `siteId`, `categoryId`, `q`, `page`, `limit`, `sort`.

```json
{
  "columns": [
    { "group": "core", "label": "Core", "fields": ["name", "description", "price", "images"] },
    { "group": "shipping", "label": "Shipping", "fields": ["weight", "dimensions", "shipsFrom"] },
    { "group": "policies", "label": "Policies", "fields": ["returns", "warranty"] },
    { "group": "specifications", "label": "Specifications", "fields": ["attributes"] },
    { "group": "compatibility", "label": "Compatibility", "fields": ["compatibleWith"] },
    { "group": "agent_data", "label": "Agent data", "fields": ["useCases", "faqs", "machineSummary"] }
  ],
  "items": [
    { "productId": 9, "name": "Blue Tee", "slug": "blue-tee", "siteId": 1, "score": 64,
      "groups": { "core": { "complete": 4, "total": 4, "state": "complete" },
                  "agent_data": { "complete": 1, "total": 3, "state": "partial" } },
      "issueCount": 3 }
  ],
  "total": 128, "page": 1, "limit": 20
}
```


`state`: `"complete" | "partial" | "empty"`. The contract previously also listed `"conflict"`;
nothing can currently produce it, so it is not emitted rather than declared and never used.

`columns` carries only groups with real fields behind them. Everything else is in `notMeasured`:

```json
{ "notMeasured": [ { "group": "agent_data", "label": "Agent data",
    "fields": ["useCases", "faqs", "machineSummary"],
    "reason": "Agent-data fields are not available to edit yet, so they are not scored. …" } ] }
```

**History is never backfilled.** A score is a function of the catalog as it was, and yesterday's
catalog is gone — so a store scored for three days returns three points, not a flat line invented
back to its creation date. Snapshots are written when the overview is computed, at most once per
scope per day, and an empty series comes back with a `note` saying why rather than zeros a chart
would draw as a crash to nothing.

---

## 10. Channels ✅ LIVE (2026-12-28)

Migration 0088, applied. Client service: `lib/api/channels.ts`. Screen: `/dashboard/channels`.

A channel is a way a store's products reach a shopper or an AI assistant. The page says which ones work now, for
each store. **A status is worked out when it is asked for and never stored**, so it cannot say something works after
it has stopped (D159).

### `GET /api/channels`
`catalog.read`. A fixed list, not paged, for the stores the caller can reach. → `{ "items": [Channel] }`

```ts
type ChannelStatus =
  | "connected"        // working now
  | "waiting"          // set up; the other side has not collected anything yet. Not an error
  | "action_required"  // on, but something the merchant can fix stops it
  | "not_connected"
  | "not_available";   // Markii does not do it

type Channel = {
  id: "product_pages" | "llms_txt" | "agent_md" | "google_merchant" | "microsoft" | "meta" | "chatgpt"
    | "card" | "mcp" | "assistant_checkout",
  name: string, kind: "document" | "feed" | "payment" | "tool", about: string,
  status: ChannelStatus,           // the store that most needs attention decides it
  message: string | null,
  href: string | null,             // the dashboard page that sets it up
  steps: string[], docsUrl: string | null,   // how to connect the other side
  feed: "microsoft" | "meta" | "chatgpt" | null,  // the `channel` for `channels.setFeed`
  stores: {
    siteId: number, name: string, slug: string, status: ChannelStatus, message: string | null,
    url: string | null, lastReadAt: string | null,
    lastReadBy: string | null,     // what the reader called itself, never proof of who it was
    products: { listed: number, leftOut: { reason: string, count: number }[] } | null
  }[] | null                       // null: the same for every store
}
```

x402 is on hold (D87) and is not listed.

### `channels.setFeed` (action)
`{ siteId, channel: "microsoft" | "meta" | "chatgpt", enabled }` → `{ siteId, channel, enabled, url }`. `catalog.write`,
medium, undoable. `url` is what the merchant gives the other site.

### `GET /feeds/microsoft.xml` · `/feeds/meta.xml` · `/feeds/chatgpt.jsonl` (storefront host)
The product files. Each answers `404` until its channel is turned on and the store is live. Google's RSS 2.0 for
Microsoft and Meta; one JSON object per line for ChatGPT, whose shopping feed takes only stores OpenAI has accepted.

- **One entry per option** (D163, 2026-12-28), such as each size and color, with its own price, stock and barcode. They share a group id,
  and each link opens the product with that option chosen (`?variant=`). A product in one option is one entry. `leftOut` and `listed` count products.
- In the store's own language and currency, and **at the price a shopper pays**: a required add-on
  is included, as it is on the product page (`asListed`, `lib/channels/catalog.ts`). The Google sync uses the same.
- **On sale, both prices are sent**: the regular one and the sale one (D164).
- Left out: members-only products, renewing memberships, and products with no photo or no price. ChatGPT's also
  leaves out products with no brand, which it refuses.
- An option with no price is left out while the others are listed. An option past zero that the store goes on selling is
  "out of stock" here, because these sites ask for the date it will be back.
- Photos are the product's: an option has none of its own.
- Links carry `utm_source`, so the sales they bring are counted (§14).
- The file is written out as it is read. **A failure part way breaks the download off**: a short file would look complete and
  take everything missing from it off sale.
- `lastReadAt` is any download except one opened in a web browser.

**Dropped from the plan:** `GET /api/channels/:id`, `validate`, `connect`, `sync` and `history`. The files are collected by
the other site on its own schedule, so there is nothing to send, no login to keep and no sync to record. Google, which
Markii does send to, stays under `/api/integrations` (§8).

---

## 11. Product agent-data extension: partly LIVE (2026-12-28)

✅ **LIVE** (D160; migration 0088, applied): three fields on **Product** (§4), accepted by `POST` and `PATCH /api/products`.

| Field | Value |
|---|---|
| `brand` | Up to 70 characters, or null. Never filled in with a guess |
| `gtin` | The barcode number: 8, 12, 13 or 14 digits with a correct check digit, or null. Spaces and dashes are removed |
| `condition` | `new` (default), `refurbished` or `used` |

They are in the product page's JSON-LD, the read API (§23), the Google sync and the product files (§10). With several
options the product's `gtin` is not published, since each option is a different item: each variant's `barcode` is published
instead, when it is a real barcode number (`publicGtin`, D163).

🟡 **PLANNED**: everything else in this section. No field below exists yet.

```ts
{
  // …existing Product fields…
  attributes: [{ key: "material", label: "Material", value: "Organic cotton",
                 unit: string | null, source: "merchant" | "import" | "inferred" }],
  useCases: string[],              // "Everyday wear", "Gifting"
  compatibility: [{ label: "Fits", value: "US sizes 6–12" }],
  restrictions: [{ type: "age" | "region" | "license" | "shipping", value: "Not shipped to EU" }],
  faqs: [{ question: string, answer: string }],
  machineSummary: string | null,   // one-paragraph agent-facing description
  policies: { returns: string | null, warranty: string | null, shipping: string | null },
  availability: "in_stock" | "out_of_stock" | "preorder" | "backorder",
  freshness: { lastVerifiedAt: string | null, staleAfterDays: number | null }
}
```

### `GET /api/products/:idOrSlug/health` (Health tab)

```json
{
  "score": 64,
  "components": [ { "key": "product_data", "score": 70 } ],
  "fields": [
    { "field": "description", "state": "complete" | "partial" | "empty" | "conflict" | "stale",
      "message": null, "severity": null }
  ],
  "issues": [ ReadinessIssue, ... ],
  "conflicts": [ { "field": "price", "sources": ["markii", "shopify"], "values": ["19.99", "24.99"] } ]
}
```

### `GET /api/products/:idOrSlug/preview` (Channel Preview tab)
Query: `format=human|json_ld|llms_txt|agent_md|mcp|acp|ucp` (repeatable).

```json
{ "previews": [ { "format": "json_ld", "contentType": "application/ld+json", "content": "{…}" } ] }
```

Deterministic serialization of the **saved** product — same input, same output.

---

## 12. Agent Test Lab ✅ LIVE (2026-12-28)

Migration 0088, applied. Client service: `lib/api/test-lab.ts`. Screen: `/dashboard/test-lab`.

A merchant asks a shopper's question, and a real model shops in their store and says what it would recommend, what
it passed over and what the store does not say (D162). It sees only what the store publishes: search results,
product records and page text. **It is believed about its reasons and never about facts**: names, prices, stock and
whether checkout works come from the store's records, and a product it did not come across is dropped.

### `POST /api/test-lab/run`
`catalog.read`, **a signed-in person only** (an API token is refused). Body: `{ siteId, query, shopper, model?, scenarioId? }`.
`query` is up to 300 characters; `shopper` is `everyday`, `budget`, `gift` or `exacting`; `model` is as in §27.
Answers when the run has finished, 150 seconds at most → `{ "run": TestRun }`

```ts
type TestRun = {
  id: number, siteId: number, scenarioId: number | null, query: string,
  shopper: string, shopperName: string, modelName: string, createdAt: string,
  result: {
    answer: string,
    looked: { searches: { query: string, found: number }[], productsRead: number, readPages: boolean },
    picked:   (SeenProduct & { reason: string })[],
    rejected: (SeenProduct & { reason: string, missing: string[] })[],
    missing: string[],
    checkout: { ready: boolean, blockers: { text: string, fix: "billing" | "store" | "payments" | null }[] },
                                                        // checked, not asked of the model. `fix` is the page that puts it right
    live: boolean                                       // false: only the merchant can see the store so far
  }
}
// SeenProduct = { id, name, url, priceMinor, priceMaxMinor, currency, inStock }
```

`blockers` were plain sentences until 2026-12-28; saved runs from before are returned in the new shape with `fix: null`.
Link a product by `id`, never by name.

It spends the monthly allowance the agents share, recorded as `test_lab`. Refusals: `409 QUOTA_EXCEEDED`,
`429 RATE_LIMITED`, `503 CONFIGURATION_REQUIRED`, and `502 UPSTREAM_ERROR` when the model gave no answer, which says nothing
about the store and saves no run.

### `GET /api/test-lab/runs`
`catalog.read`. Query: `siteId`, `scenarioId`, `page`, `limit`. Newest first. Runs are kept 13 months.

### `GET /api/test-lab/scenarios`
`catalog.read`. Query: `siteId`. → `{ items: [{ id, siteId, name, query, shopper, createdAt, lastRun }], shoppers: [{ id, name, about }] }`

### `testLab.saveScenario` · `testLab.deleteScenario` (actions)
`{ siteId, name, query, shopper }` and `{ scenarioId }`. `catalog.write`, low, undoable. At most 50 per store, and a name is used once per
store. Deleting one keeps its results.

**Dropped from the plan:** `confidence`, `score` and `constraintsUsed`. A number the model gives for its own certainty measures nothing.

---

## 13. Orders (promoted from Finances) — ✅ LIVE

`GET /api/orders`, `GET /api/orders/export`, and `GET /api/orders/:id` are ✅ LIVE; the timeline
ships **inside** the detail response rather than as its own call (§18.7). Client service:
`lib/api/orders.ts` — `listOrders`, `ordersExportUrl`.
Settlement history moves under Orders as a tab (FR-OR-06); §7's finances endpoints stay live and
back it.

### Extended Order entity — 🟡 aspirational

**Nothing below this line is a column yet.** `channelId`, `environment`, `paymentRail`,
`exception`, `payment`, `fulfillment`, and `buyerAuthorization` were sketched against a schema
that was never built. What the live routes return is the v1 **Order** plus §18.7's
`financialStatus`, `fulfillmentStatus`, the money split (`subtotalMinor`, `discountMinor`,
`taxMinor`, `shippingMinor`, `refundedMinor`), `email`, and `cancelledAt` / `cancelReason`.
`GET /api/orders/:id` adds **`shippingAddress`** (the cart's `Address`, §18.4, or `null`) and **`shippingMethod`** (the
delivery option by the name it was sold under, or `null`; unknown before 2026-12-25) (D88). The
rail lives in `provider` (`x402 | stripe`).

```ts
{
  // …existing Order fields from §"Order (transaction)"…
  channelId: string | null,        // "chatgpt_acp" — where the order originated
  environment: "test" | "production",
  paymentRail: "x402" | "card" | "stripe" | "paypal" | "external",
  paymentStatus: "pending" | "authorized" | "captured" | "failed" | "refunded" | "partially_refunded",
  fulfillmentStatus: "unfulfilled" | "partially_fulfilled" | "fulfilled" | "not_required",   // live, §18.7
  exception: {                     // null when healthy (FR-OR-05)
    code: "authorization_failed" | "inventory_changed" | "payment_pending" | "fulfillment_blocked",
    message: string,
    since: string
  } | null,
  items: [{ productId: number, name: string, slug: string, quantity: number,
            unitPriceCents: number, totalCents: number }],
  payment: {                       // PaymentSummary
    rail: string, status: string, amountCents: number, currency: string,
    processorReference: string | null,   // tx hash, Stripe PI id, …
    authorizedAt: string | null, capturedAt: string | null,
    refundedCents: number
  },
  fulfillment: {                   // FulfillmentSummary
    status: string, carrier: string | null, trackingNumber: string | null,
    shippingAddress: { line1, line2, city, region, postalCode, country } | null,
    shippedAt: string | null, deliveredAt: string | null
  },
  buyerAuthorization: {            // what the agent was permitted to do
    agentName: string, principal: string | null,
    method: "x402_signature" | "delegated_token" | "api_key" | "unknown",
    scope: string | null, authorizedAt: string | null, verified: boolean
  }
}
```

### `GET /api/orders` ✅ LIVE

**Every order has a `number` and an `id`** (D167, 2026-12-28; migration 0091, applied). `number` is what people see and say: it counts
per store from 1001, so two stores can both have an order 1001. `id` is what every route, link and action takes. Show the
first, send the second. Orders from before the change kept their old number, which was their `id`. Shoppers' own order
pages go by number, `/account/orders/{number}`, and links already sent still open. A completed checkout answers both
`orderId` and `orderNumber`. The database gives each order its number as it is written, so no code path can forget to.

Query: `q`, `number`, `siteId`, `customerId`, `productId`, `status`, `financialStatus`,
`fulfillmentStatus`, `provider` (`x402|stripe` — the payment rail), `from`, `to`, `page`, `limit`,
`sort` (`-createdAt|createdAt|amountCents|-amountCents`). `q` matches the order number (with or without `#`), buyer email,
tx hash, agent name, and product name.

**The filters are the columns that exist.** `channelId`, `environment`, `exception`,
`paymentRail`, and `paymentStatus` were written against the planned schema above and have no
column behind them; the route answers **400 naming the replacement** rather than accepting a
filter it cannot honour — an ignored filter returns the whole list, which reads as a match.

→ paginated **Order**, each row extended with `customerId`, `customer` (`{ id, email, name }` or
`null`), `itemised`, `lineCount`, `unitCount`, and `refundableMinor`, plus:

```json
{ "totals": { "orderCount": 65, "testOrderCount": 4, "byCurrency": [
  { "currency": "USD", "orderCount": 61, "paidOrderCount": 58,
    "grossMinor": 152300, "refundedMinor": 4200, "netMinor": 148100 } ] } }
```

**Totals are grouped by currency and never summed across it** — a store selling in EUR and USD
has two totals, and one merged number is not money in either (D31). x402 orders are in no currency's figures and are
counted in `testOrderCount` (D83, §7). `grossMinor` counts
`status: "success"` only: pending and failed orders are requests, not receipts. `orderCount`
still covers every matched row, so a status filter never looks like an empty result.

The export has `order_number` beside `id`, and so has the settlements export (§7).

### `GET /api/orders/pending-payments` ✅ LIVE (D169, 2026-12-28)

Bank payments accepted at checkout that have not arrived, oldest first. Query: `siteId`, `page`, `limit`. **None is an order**:
it has no number, and nothing in it should be sent. `listPendingPayments` in `lib/api/server.ts`.

→ `{ items: [{ id, store: { id, name }, email, amountMinor, currency, items: [{ title, variantTitle, quantity }], since }], total, page, limit }`

### `GET /api/orders/:id/timeline` — ❌ not built, and not planned

The timeline arrives as `timeline` on `GET /api/orders/:id` (§18.7), typed as `order_events`. A
second call would let a screen show a total and a refund history that disagree, because each half
arrived at a different moment. The shape below is the sketch, not the live one:

```json
{ "events": [
  { "id": "evt_1", "type": "order_created" | "payment_authorized" | "payment_captured"
        | "payment_failed" | "inventory_reserved" | "fulfillment_updated" | "refund_issued"
        | "exception_raised" | "note",
    "status": "success" | "warning" | "error" | "info",
    "message": "Agent authorized 145.00 USDC",
    "actor": { "type": "agent" | "merchant" | "system", "name": "ClaudeBot" },
    "metadata": { }, "occurredAt": "2026-07-26T18:00:00.000Z" } ] }
```

### `GET /api/orders/export` ✅ LIVE

Same filters as the list, **from the same builder** — an export that filtered differently from the
screen it was launched from is the copy that reaches an accountant. → `text/csv`, newest first,
`attachment; filename="markii-orders-YYYY-MM-DD.csv"`, `cache-control: private, no-store`.

Columns: `id, created_at, site, status, financial_status, fulfillment_status, payment_rail,
currency, subtotal, discount, tax, shipping, total, refunded, email, product, quantity, tx_hash,
agent, shipping_method, ship_to_name, ship_to_line1, ship_to_line2, ship_to_city, ship_to_region,
ship_to_postal_code, ship_to_country, ship_to_phone`.

`product` names every item, add-ons included (`Mug x 2; Poster + Oak frame`), and `quantity` counts them all. The list and
this file find an order by any item on it: `productId` matches a line or an add-on, `q` also matches names, add-ons and SKUs,
and `customerId` includes orders that customer placed as a guest (2026-12-26, D123; `lib/commerce/order-items.ts`). Before
that, all of these looked at the order's first item only.

Money is written **per row against its own currency's exponent** (D31, `decimalMinor`), as a plain
decimal with no symbol and no grouping separator — `$1,523.00` is two columns in a
comma-separated file.

**Over 10,000 rows the route answers 400 telling the caller to narrow the range.** A CSV truncated
at row 10,000 is indistinguishable from a complete one, and streaming only moves the problem: a
stream that hits the function timeout also arrives looking finished.

`GET /api/finances/sites/:idOrSlug/export` stays ✅ LIVE and covers a single site's transactions.

Operational mutations are **settled, and they are not routes**: `orders.refund`, `orders.cancel`,
`orders.fulfill`, `orders.updateShipment`, `orders.cancelShipment`, `orders.updateContact`, `orders.addNote`, and
`orders.resendConfirmation` are registry actions invoked
via `POST /api/actions/:id` (§18.7, §22 rule 1). The routes in this section stay read-only.

---

## 14. Sales analytics ✅ LIVE (2026-12-28)

Migration 0088, applied. Client service: `lib/api/analytics.ts`. Screen: `/dashboard/analytics`, above §6's page views.

**No cookies and no following a shopper between pages** (G7, D161). So a shopper's source is known only on the page
they arrive at: a cart started there is counted for it, and the order keeps the cart's. One started later is *not known*, a
row of its own that is never shared out among the others.

All take `siteId`, `from`, `to` and `tz`, and need `analytics.read`. `tz` names the time zone `from` and `to` are days in, UTC
without it. The last 28 days when no dates are given.

### `GET /api/analytics/funnel`

```ts
{
  from: string, to: string,
  countedFrom: string | null,   // set when the period starts later than asked, because counting did
  stages:   { views: number, carts: number, checkouts: number, orders: number } | null,  // null: nothing counted yet
  previous: { … } | null,       // the same number of days before; null when not counted for all of them
  sources: [{ source: string | null, name: string,
              kind: "assistant" | "search" | "social" | "listing" | "email" | "other" | null,
              visits: number | null, carts: number, checkouts: number, orders: number,
              sales: [{ currency, orderCount, netMinor, … }] }],   // per currency, after refunds
  products: [{ productId, name, slug, siteName, views, sold }],    // the 10 most viewed
  testOrderCount: number        // x402 orders, left out of everything here
}
```

`null` is *not measured yet*, never zero. Every step is counted over the same days. `views` are product pages opened by
people; assistants and search engines Markii recognises are in §6. A cart counts once, and so does its checkout.

### `GET /api/analytics/searches`
→ `{ from, to, total: number | null, top: [{ term, searches, found, lastAt }], nothing: [ … ] }`. 20 of each. `nothing` is what found no
product the last time it was searched. Counted in whole UTC days. Only the words are kept, never who searched, and
an email address, a web address or anything with seven or more digits is not kept. At most 500 different
searches a day for one store.

### `GET /api/analytics/export?what=sources|searches`
`text/csv`. Sources have one row per currency. Over 10,000 rows answers `409`.

What these count is kept 13 months, like page views (D77).

**Dropped from the plan:** *Recommended* and *impressions*, because no assistant tells a store when it shows or recommends a
product; and `failures`, whose useful half is `nothing` above.

---

## 15. Automations, activity, notifications, team 🟡 PLANNED (P2)

### AutomationService — `listTasks`, `approveTask`, `rejectTask`

```ts
// AutomationTask
{
  id: string,
  type: "missing_attributes" | "stale_inventory" | "bundle_suggestion" | "substitution"
      | "sync_failure" | "failed_checkout_investigation",
  title: string,
  explanation: string,             // why this is suggested
  expectedImpact: string,
  status: "suggested" | "approved" | "rejected" | "applied" | "awaiting_backend",
  affectedProducts: [{ id: number, name: string, slug: string }],
  proposedChanges: [{ field: string, current: string | null, proposed: string }],
  createdAt: string
}
```

- `GET /api/automations/tasks` — query `type`, `status`, `siteId`, `page`, `limit`.
- `POST /api/automations/tasks/:id/approve` → `200` **AutomationTask**. If execution is not wired,
  it must return `status: "awaiting_backend"` — never `"applied"` (FR-AU-04).
- `POST /api/automations/tasks/:id/reject` — body `{ "reason": string | null }`.
- `GET /api/automations/history` — paginated **ApprovalEvent**
  `{ id, taskId, action: "approved"|"rejected"|"applied", actor, note, occurredAt }`.

No autonomous execution is in scope.

### ActivityService — `listEvents`, `listNotifications`, `resolveNotification`

- `GET /api/activity` — query `category` (`catalog|channel|agent|deployment|order|error`),
  `siteId`, `from`, `to`, `page`, `limit`. → paginated **ActivityEvent**
  `{ id, category, type, message, actor: { type, name }, severity, link, occurredAt }`.
- `GET /api/notifications` — query `severity` (`critical|warning|info`), `status`
  (`unread|read|resolved`). → paginated **Notification**
  `{ id, severity, title, message, status, action: { label, href } | null, createdAt }`.
- `POST /api/notifications/:id/resolve` → `200` **Notification**.

### Team & settings

- `GET /api/team` → `{ "items": [ TeamMember ] }` —
  `{ id, name, email, role, status: "active"|"invited"|"disabled", lastActiveAt }`.
- `POST /api/team/invite` — `{ "email", "role" }` → `201` **TeamMember** (`status: "invited"`).
- `PATCH /api/team/:id` — `{ "role" }` · `DELETE /api/team/:id`.
- `GET /api/roles` → `{ "items": [ { "key": "catalog_manager", "label": "Catalog Manager",
  "permissions": ["catalog.read", "catalog.write"] } ] }`

Roles: `owner`, `administrator`, `catalog_manager`, `commerce_manager`, `analyst`, `developer`,
`viewer`. **UI model only** — no enforcement until auth exists. Never imply an invitation was
delivered when no mail service is wired.

---

## 16. Accounts, organizations, staff — ✅ LIVE (Phase A complete)

> ### ✅ MFA is LIVE and mandatory for merchants (D40, 2026-08-08)
>
> Every staff account enrols a TOTP factor and is challenged to `aal2` at every sign-in.
> **Shoppers are never affected** — the check keys on `user_kind`, and guest checkout would make
> shopper MFA bypassable anyway.
>
> | Route | |
> |---|---|
> | `GET /api/auth/mfa` | Status and gate. Reachable at `aal1` — otherwise there is no way *out* of the gate |
> | `POST /api/auth/mfa/enroll` | Start. Returns the TOTP secret/URI **once** |
> | `PUT /api/auth/mfa/enroll` | Confirm with a code. Issues 10 recovery codes, shown **once** |
> | `POST /api/auth/mfa/challenge` | `aal1` → `aal2`. Also the **step-up** endpoint |
> | `POST /api/auth/mfa/recover` | Spend a recovery code; removes the factor, signs out the person's other devices, and forces re-enrolment |
>
> **Enforcement lives in `getSession()`**, not in the wrappers. `requireSession` (used by `/api/me`)
> and `requireAuthContext` (used by every `orgHandler` route) are both real entry points, so a check
> in one protects half the surface — the first version guarded only the second, and `/api/me` served
> unenrolled merchants until the tests said so.
>
> **`403 MFA_REQUIRED`, never `401`.** The caller *is* authenticated; a 401 sends them to a sign-in
> form that cannot fix it. `error.details.gate.status` is `enroll` or `challenge`.
>
> **API tokens are exempt.** A scoped token is its own credential, minted by an already-protected
> session; refusing it breaks every server-to-server integration while protecting nothing its holder
> could not already reach. A stolen *browser* session is what MFA answers.
>
> **Step-up** (`requiresStepUp` in the registry, §22) requires a factor presented within **15
> minutes** before anything that moves money or grants access. It reads the AMR timestamp, not
> `aal2` — a session that cleared MFA this morning is still `aal2` tonight, and treating that as
> consent to move a payout address is the unattended-laptop gap it closes. Skipped on dry runs, so a
> proposal can be rendered before the challenge. Tokens and `system` actors are exempt; **agents are
> not** — they are challenged through the human they act for.
>
> **Recovery codes are the reason this is shippable.** Supabase provides TOTP and no backup codes,
> so without them a lost phone means a lost store. Ten per account, salted scrypt, single-use,
> constant-time comparison, destructive regeneration.
>
> **They work without the authenticator since 2026-12-27** (D129), which is the only time anyone needs one. The
> factor was removed with the merchant's own session, and Supabase refuses that until the factor has been passed: a
> locked-out merchant got `502` and lost a code at each try. It now goes through Supabase's admin API. If the factor
> cannot be removed the answer is still `502`, and the code is given back. `503` without the service key, before any
> code is spent.
>
> The enrolment, challenge and recovery **screens** are built (`app/(auth)/mfa/*`, verified 2026-08-10 —
> this note called them unbuilt until 2026-11-26).

> **Status (2026-07-31).** ✅ **LIVE:** `POST /api/auth/sign-up · sign-in · sign-out ·
> reset-password · update-password`, `GET /api/auth/callback`, and `GET /api/me`. Sessions are
> httpOnly/`sameSite=lax` cookies written server-side (D30, verified end to end); `proxy.ts`
> refreshes them and redirects signed-out `/dashboard` traffic to `/sign-in`. Sign-up provisions the
> user's first org and an `owner` staff row in one transaction, idempotently. Roles resolve to
> permissions in `lib/auth/permissions.ts`, and the action registry's authorization resolver
> (§22) now reads the staff record instead of denying everything.
>
> ✅ **§1–8 are now org-scoped.** Every data route requires a session and derives scope from it —
> `orgId` is never accepted from the client. `sites.orgId` is the single root; categories, products,
> orders, and traffic reach their org through `siteId`, so there is one choke point rather than five
> denormalized copies that can disagree. `integrations` moved from a `provider` primary key (which
> made it silently single-tenant) to `(orgId, provider)`.
>
> Verified with two live tenants: every list returns `n=0` for the non-owner, every by-id read
> returns **404** (never 403 — that would confirm the id exists), and cross-tenant `PATCH`/`DELETE`/
> `deploy` all fail with the target row unchanged.
>
> ✅ **`GET`/`PATCH /api/org`, `GET /api/org/staff`, `POST /api/org/staff/invite`, and
> `PATCH`/`DELETE /api/org/staff/:id` are live.** `PATCH /api/org` delegates to `org.updateProfile` (D65): audited,
> open while a bill is unpaid, refused during a suspension. Changing `billingEmail` also updates the Stripe customer, and answers `502` with
> nothing saved if Stripe does not respond. `planId` is not settable through `PATCH /api/org` —
> plans change through billing (§17), not by editing the profile. `owner` is not an assignable role:
> there is one owner, recorded on `organizations.ownerId`, changed only by `org.transferOwnership` (below), and
> neither the owner's staff row nor your own may be edited through the staff routes.
>
> ✅ **Invitations work end to end (2026-12-25, D64).** Until then an invitation was a row nothing ever
> connected to a person: it used a seat, sent no mail, and signing up with the invited address made a
> separate organization. Now `POST /api/org/staff/invite` emails a link and answers with `inviteUrl`
> and `invitationEmail: { sent: true } | { sent: false, reason }` — never reported as sent unless the
> provider accepted it, and the link is there to pass on by hand when it did not.
>
> - **The invited address is the credential, not the link.** Accepting needs a signed-in merchant
>   account with that **confirmed** address and MFA done, so a forwarded link lets nobody in.
> - An invitation is the `staff` row itself (`status: "invited"`, no `userId`). It does not expire;
>   removing the member cancels it. `PATCH` may change its role and stores but not its status (`409`).
> - **Signing up with an open invitation makes no organization.** Such a person has a session and no
>   org, so `GET /api/me` and every org route answer `401`; the dashboard sends them to `/invite`,
>   where they join or make their own.
> - Mail is capped at 50 a day per organization and 5 a day per address (`429 RATE_LIMITED`).
>
> ✅ **Team and token changes are registry actions** — `team.invite`, `team.resendInvitation`,
> `team.updateMember`, `team.removeMember`, `tokens.create`, `tokens.revoke` — so each one is in the
> audit log; accepting is recorded as `team.acceptInvitation`. **Granting** access (invite, update,
> create a token) is `high` and needs a fresh second factor: the dashboard gets `403 MFA_REQUIRED` when
> it is stale, and **an API token is refused with `HUMAN_APPROVAL_REQUIRED`** and may only propose.
> **Removing** it needs neither, and works while the account is held or suspended. The REST routes
> below delegate to them.
>
> **API tokens outlive the person who made them** (D132, 2026-12-27). `team.removeMember` answers with the ones still
> working (`tokensStillActive: [{ id, label, role, prefix, lastUsedAt }]`), and `revokeTokens: true` revokes them in the
> same transaction. Never done unasked: a token usually runs something the business needs. A token that reaches stores the
> caller does not is left, and listed. `GET /api/org/tokens` items carry `createdByUserId`.
>
> **An API token can expire** (D153, 2026-12-27; migration 0086, applied). `POST /api/org/tokens` takes `expiresAt`, an
> ISO date and time with an offset, in the future; leave it out, or send null, for one that works until it is revoked. It cannot
> be changed later. Items carry `expiresAt` and `expired`, and an expired one stays listed until it is revoked. Using it answers `401`
> with "This API token expired on 2026-12-20. …", on `/api/mcp` too. `tokensStillActive` leaves expired ones out.
>
> ✅ **The owner can hand the account on** (2026-12-26, D107): `POST /api/actions/org.transferOwnership` with
> `{ memberId }`, an active member. At once they hold `owner` and every store, and the caller becomes an
> `administrator`. Only the current owner, signed in, with a fresh second factor: `403` for anyone else whatever their
> role. `409` when the member has not joined, is disabled or already is the owner. Returns `{ owner, previousOwner }`.
> The billing email, plan and payment accounts do not change. Both people and the billing address are emailed.
>
> ✅ `sites.orgId` and `integrations.orgId` are now **`NOT NULL`** (migration `0005`, with a guard
> that names any orphans rather than failing on a bare constraint violation).
>
> ✅ **Scoped API/MCP tokens are live** — `GET`/`POST /api/org/tokens`,
> `DELETE /api/org/tokens/:id`. `Authorization: Bearer mk_live_…` authenticates any `/api/*` route,
> with the **same permission checks as a human** (§22 rule 4) and the token's own role, never a
> user's session. Only a SHA-256 is stored: the plaintext is returned once at creation and is
> unrecoverable, `owner` is not a mintable role, and revocation is a soft delete so past audit
> entries stay attributable.
>
> **Token calls are rate limited — ✅ LIVE 2026-09-15 (G12).** 300 requests per minute per token,
> fixed window, on every `/api/*` route a token can authenticate to (`API_TOKEN_RATE_LIMIT`). The
> budget rides every token reply as `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset`,
> error replies included, and a refusal is `429`
> `{ error: { code: "RATE_LIMITED", message, details: { retryAfterSeconds } } }` with
> `Retry-After`. It is checked **after authentication and before authorization**, so an anonymous
> flood fills no counter and an over-budget token is refused for budget, never told `FORBIDDEN`.
> **Cookie sessions are not counted** and carry no `RateLimit-*` headers — a dashboard render fans
> out a dozen calls, and how a session comes to exist is already gated (MFA, the auth limits
> below). The MCP server has its own 120/min budget on `/api/mcp`, and its `read_*` tools forward
> to these handlers with the same token, so an MCP read is counted on both; the REST ceiling is
> kept above MCP's for that reason. Fails open, like every limiter here.
>
> ✅ **Org switching** — `POST /api/org/switch { orgId }`. `GET /api/me` now also returns
> `organizations: [{ id, name, slug, role, active }]` so the dashboard can render a switcher from
> one call. Membership is re-checked server-side on every switch and every request, which is why the
> active-org cookie is a preference rather than a credential.
>
> ✅ **`GET /api/org/sessions` and `DELETE /api/org/sessions/:id` are LIVE (2026-09-07)**, and
> with them §16 has nothing left planned.
>
> **They are the caller's own browser sessions, not the org's.** The shape §16 pins carries no
> user — `{ id, userAgent, ip, createdAt, lastActiveAt, current }` — and that is the right scope:
> offboarding is already answered by `PATCH`/`DELETE /api/org/staff/:id`, since `listMemberships`
> filters on `status = 'active'` and a disabled member is refused on their next request without a
> session row being touched. What nothing answered was the other question — *which devices am I
> signed in on, and can I cut one off?*
>
> **They read and delete Supabase's own `auth.sessions`, not a mirror** (`lib/auth/sessions.ts`).
> A mirror would be a second source of truth for whether someone is signed in, and the copy that
> drifted would be the one the revoke button writes to. The cost is a dependency on a schema Markii
> does not migrate, confined to that one module so a Supabase upgrade breaks a settings screen
> rather than the auth path — nothing in `getSession()` reads these rows.
>
> **Cookie-only: both answer `401` to an API token**, exactly as `GET /api/me` does and for the same
> reason — a token has no browser session, and its equivalent list with its own revoke is
> `/api/org/tokens`. They call `requireSession()` rather than `orgHandler`, which is also why they
> carry no `permission`: this is not org data gated by a role, it is the caller reading their own
> sessions, which every role may do and no role may do for anyone else.
>
> **Revoking the current session is allowed**, and is how a "sign out everywhere" control is built —
> refusing it would make the session an attacker is most likely to be holding the only one that
> cannot be cut off. The response carries `wasCurrent` so the dashboard redirects to `/sign-in`
> instead of re-rendering against a dead cookie. A session that is not the caller's is a **404**,
> never a 403: a 403 confirms the id names somebody's real session.
>
> ⚠️ **Revocation is not instantaneous, and the response does not claim it is.** Deleting the row
> cascades `auth.refresh_tokens` and `auth.mfa_amr_claims` (`ON DELETE CASCADE`, verified against
> the live schema), so the session can never mint another access token — but a JWT already issued is
> verified by signature, not by a database lookup, and stays valid until it expires: **an hour on
> Supabase's default**. Closing that window means a denylist consulted on every authenticated
> request, which is a real cost on the hot auth path and a new way to lock every merchant out if it
> misfires. Say "signed out", not "cut off instantly", in the UI.
>
> Two smaller decisions: `lastActiveAt` comes from `updated_at`, which moves when GoTrue refreshes a
> session — **not** `refreshed_at`, which sounds better and is `timestamp without time zone` where
> every neighbour is `timestamptz`, so folding it in would reinterpret it in the connection's
> timezone. And `userAgent` is `string | null`, because a client may send no `User-Agent` at all;
> `lib/api/org.ts` had it typed `string` while the route did not exist, which would have made
> TypeScript promise a value the API can genuinely omit.
>
> MFA is live (D40, above); the audit log is live (2026-09-06, below).
>
> ✅ **`GET /api/org/audit` is LIVE (2026-09-06).** It was blocked on there being anything to
> audit — `action_invocations` existed but nothing was defined as an action, so the log would have
> been permanently empty. The Phase C actions settled that.
>
> **It is a view over `action_invocations`, not a second table.** §22 rule 5 already records every
> invocation, so an audit log with its own writes would drift from the registry's the first time
> someone updated one and not the other. `/api/actions/invocations` is the same rows from the
> registry's side; this route resolves actor names, lifts the touched entities out of the diff,
> reports where the call came from, and filters the way a person reviewing a history asks.
>
> **Migration 0036 added the "where".** The table had recorded *who* since 0001 and never the
> caller's address, so §16's own contract line ("actor, action, entity, before/after, IP") could not
> have been answered. `ip_address` and `user_agent` are stamped in `requireAuthContext` — the one
> function both authenticated entry points share — so every action invoked over HTTP is attributed
> without a call site opting in, and a route added later cannot quietly omit it. **Null is a real
> answer**: a seed, a migration, and the scheduled sweep have no client address, and the rows
> written before 0036 were not backfilled with a placeholder. It is a **lead, never an identity** —
> `x-forwarded-for` is only as trustworthy as the proxy in front of the origin, and nothing
> authorizes on it.
>
> ⚠️ **The gate is `org.audit`, not `org.read`** — and tightening it **closed a live hole**.
> `org.read` is in `READ_ONLY`, so every role including `viewer` held it, and
> `/api/actions/invocations` was serving the org's entire change history — with each invocation's
> validated input — to an `analyst` seat. `org.audit` is new in `lib/auth/permissions.ts` and
> resolves only for `owner` and `administrator` (both take the whole `PERMISSIONS` array; every
> other role is an explicit list). **Both routes moved together**: two endpoints over one table
> cannot hold two permissions, or the looser one is the real permission.
>
> **Query:** `actorType` · `actorId` · `actionId` · `riskTier` · `ok` · `from` · `to` · `page` ·
> `limit`. An unrecognised `actorType` or `riskTier` is a **400, never a silent no-op**. `?ok=false`
> is the incident view — refused attempts are audited, and "who tried what and was refused" is the
> half that matters during one. `total` is counted under the same filters as the page.
>
> 🟡 **There is no entity filter, deliberately.** Each row reports the `entities[]` it touched, but
> "every change to product 42" is not a query this route answers. The entity lives inside the `diff`
> jsonb rather than in a column, so filtering on it means a containment query and an expression
> index to keep it off a sequential scan — worth building when a screen asks for it, and not worth
> guessing at now. **Filter by `actionId` and read the entities off the rows** until then.
>
> **Entity is plural on the response.** §16's sketch said `entity`, `before`, `after`; the table
> holds a field-level diff that may touch several fields across several entities, so the response
> carries `entities[]` (distinct, first-seen order) alongside the full `changes[]`. A flat triple
> would have made a bulk action report only its first row. `actor.name` is `string | null` for the
> same honesty: a staff row deleted after the fact leaves an id nobody can name.

**Blocking dependency for §17–21.** Tenancy model: `Organization → Stores → Staff`. An org owns
billing; stores are the existing `sites`. Recommend a managed auth provider (see `docs/PLAN.md` §4).

```ts
interface Organization {
  id: string; name: string; slug: string;
  ownerId: string;
  billingEmail: string;
  currency: string;                // billing currency, ISO 4217
  country: string;
  planId: string;
  entitlements: Entitlements;      // §17
  createdAt: string;
}

interface StaffMember {
  id: string; orgId: string; userId: string;
  name: string; email: string;
  role: "owner" | "administrator" | "catalog_manager" | "commerce_manager"
      | "analyst" | "developer" | "viewer";
  storeIds: number[] | "all";      // per-store scoping
  status: "active" | "invited" | "disabled";
  lastActiveAt: string | null;
}
```

**Per-store scoping is enforced everywhere as of 2026-11-19 (D52).** `storeIds` on a staff member
or an API token narrows every org-scoped read and write — list and single-item routes and every
registry action — not only the list routes that called `siteScopeForStaff`. Another store's item
answers `404`, like a missing one. `[]` reaches no store. A digital asset with no store can be
attached from any store, but `delivery.deleteAsset` and `delivery.replaceFile` refuse it (`403`) unless the caller reaches
every store.

**Role says what, `storeIds` says where, and both bound what a caller can hand out**
(`lib/auth/reach.ts`):

- **Org-wide changes need all-store reach** → `403 STORE_SCOPED`. That covers every action marked
  `orgWide` (all of `billing.*`, `payments.*`, `integrations.*`, `email.*`, pinned by a unit test),
  `PATCH /api/org`, `POST /api/sites`, the add-on routes, and uploading a digital asset with no store.
- **A grant never exceeds its granter** → `403 BEYOND_YOUR_ACCESS`, `details.reason: "role" | "stores"`.
  A token's or invitee's role must carry no permission the caller lacks, and its stores must lie
  within the caller's. That applies to `POST /api/org/tokens`, `POST /api/org/staff/invite`, and the
  new role and stores in `PATCH /api/org/staff/:id`. On the first two, an omitted `storeIds` means
  the caller's own stores.
- **You manage only those within your stores** → `403 BEYOND_YOUR_ACCESS`. That applies to
  `PATCH`/`DELETE /api/org/staff/:id` and `DELETE /api/org/tokens/:id`, so a member scoped to one
  store cannot disable an all-stores administrator or revoke an all-stores integration token.

| Method | Route | Notes |
|---|---|---|
| `POST` | `/api/auth/sign-up` | `{ email, password, name? }` → creates the user *and* their first org. Optional `name` is the display name (a person or a company) — written to `user_metadata` and used as the first org's name and the owner staff row. Server-side (D30). **Rate limited** (below) |
| `POST` | `/api/auth/sign-in` | `{ email, password }` → sets the session cookie. Server-side (D30). **Rate limited** (below) |
| `POST` | `/api/auth/sign-out` | Clears the session cookie |
| `POST` | `/api/auth/reset-password` | `{ email }` → sends the reset mail. Always `200`, even for an unknown address — never confirm whether an account exists. **Rate limited** (below) |
| `POST` | `/api/auth/update-password` | `{ password }`, authorized by the recovery session. **`403 MFA_REQUIRED` (`gate.status: "challenge"`) until the account's authenticator is passed**, if it has one (D129); so does `update-email`. `/reset-password` asks for the code, or a recovery code, before showing the form |
| `POST` | `/api/auth/update-email` | `{ email }` → `{ ok, pending, message }`. Requests a move; does not apply it. Both the current and new inboxes must confirm. `400` when the address is already on the account. Server-side (D30) |
| `POST` | `/api/auth/update-name` | `{ name }` → `{ ok, name }`. Sets the signed-in user's display name (person or company, not a unique handle). Writes `user_metadata.name` and every `staff.name` row for this user. Cookie-only. Server-side (D30) |
| `GET` | `/api/auth/callback` | Exchanges the emailed code for a session, then redirects. Confirmation, recovery, and any future OAuth land here |

**Rate limits on sign-up, sign-in and reset — ✅ LIVE 2026-09-13 (G12).** Each is limited on two
dimensions at once, and a refusal on either is `429` with
`{ error: { code: "RATE_LIMITED", message, details: { retryAfterSeconds } } }` plus `Retry-After`
and the `RateLimit-*` headers. The message is *"Too many attempts. Try again in N minutes."* for
both dimensions — naming the account would confirm it exists.

| Route | Per client address | Per subject |
|---|---|---|
| sign-up | 10 / hour | 50 / hour per **email domain** — the brake on a disposable-mail service minting a free month (D45) per address |
| sign-in | 30 / 15 min | 10 / 15 min per email, registered or not |
| reset-password | 10 / hour | 3 / hour per email — each accepted request is a mail from `markii.shop` |

Windows are fixed, aligned to the clock. **Attempts count before validation**, so a malformed body
is a counted attempt and not a way around the limit. Defaults are overridable by env
(`AUTH_RATE_LIMIT_*`, `.env.example`). The same limiter with the same numbers covers the storefront
shopper routes (§18.3); a plain form post there is answered with the `303` redirect and the message
in `?error=` like every other refusal on that page.

**Why Supabase's own limits are not enough:** every auth call is made server-side (D30), so the
address Supabase sees is Vercel's, shared by every merchant and shopper. Its per-address limit would
be spent by an attacker on everyone's behalf. Counting here, where the caller's own address is
still known, is what keeps one password-spraying run from locking the whole platform out of
sign-in. **Fails open** like the MCP limiter — an unreachable counter is a degraded abuse control,
not an outage. Counters are keyed on a hash of the subject, never the address itself, and rows
whose window ended more than a day ago are swept by the nightly cron (§25).

**Markii's contact form is limited too — ✅ LIVE 2026-12-25 (D79, `lib/contact-limits.ts`).**
`POST /api/contact` `{ name, email, topic?, message }` → `{ ok: true }`, no sign-in, emailed to `CONTACT_TO`.
5 an hour per client address and 3 an hour per sender email, both counted before the message is checked;
100 per UTC day across everyone, counted only for a message about to be sent. The refusal is the same
`429 RATE_LIMITED`, and its message always names `support@markii.shop`, so show it as it is. Overridable
by env (`CONTACT_RATE_LIMIT_*`). A body that is not JSON is `400`.
| `GET` | `/api/me` | Current user, org, role, entitlements — one call to boot the dashboard. **Cookie-only: answers `401` to an API token**, since a token has no user and no org switcher. Programmatic callers want `GET /api/org` |
| `GET`/`PATCH` | `/api/org` | Org profile, billing email, currency. `currency` can change at any time (D134): it is what products added in the dashboard start in (one added through the API with no currency takes its store's main one), and the threshold is in US dollars whatever it is. `GET` also returns `billingAddress` (G3, 2026-09-13) — **read-only here**; it moves through `billing.updateBillingAddress` because the write also goes to Stripe |
| `GET` | `/api/org/staff` | List staff |
| `POST` | `/api/org` | Makes a first organization for a signed-in person who has none → `201`. `403` if they already belong to one, or their access was turned off. Cookie-only |
| `POST` | `/api/org/staff/invite` | `{ email, role, storeIds }` → `201`, `status: "invited"`, `inviteUrl`, `invitationEmail`. `409` when already invited or a member |
| `POST` | `/api/org/staff/:id/resend` | Emails an open invitation again → same shape as invite. `409` once accepted |
| `PATCH`/`DELETE` | `/api/org/staff/:id` | Change role/scope, remove (or cancel an invitation). `DELETE` → `{ deleted, id, tokensRevoked[], tokensStillActive[] }`; `?revokeTokens=true` also revokes the API tokens they made (D132) |
| `GET` | `/api/invitations` | The signed-in person's own open invitations: `{ email, hasOrganization, items[] }`. Cookie-only; works with no organization |
| `GET` | `/api/invitations/:id` | Public, by its unguessable id: `{ id, orgName, role, email, signedInAs, emailMatches }`. `404` once accepted or cancelled |
| `POST` | `/api/invitations/:id/accept` | Joins, and makes that organization the active one → `{ orgId, orgName, role }`. `403` for another or unconfirmed address, or `MFA_REQUIRED`; `404` once used |
| `GET` | `/api/org/audit` | ✅ Audit log: actor (resolved to a name), action, `entities[]`, `changes[]`, IP, `occurredAt`. Requires `org.audit` — owner/administrator only |
| `GET` | `/api/org/sessions` | ✅ The **caller's own** live sessions: `{ id, userAgent, ip, createdAt, lastActiveAt, current }`, most recently active first. Cookie-only — `401` to an API token |
| `DELETE` | `/api/org/sessions/:id` | ✅ Sign that device out → `{ deleted, id, wasCurrent }`. The current session is a valid target. **404** for anyone else's, never 403. Kills the refresh chain immediately; an access token already issued lives out its hour |
| `GET`/`POST` | `/api/org/tokens` · `DELETE /api/org/tokens/:id` | Scoped API/MCP tokens (§22). Creating one needs a person: an API token gets `403 HUMAN_APPROVAL_REQUIRED` |

`GET /api/me` — the shape the dashboard boots from, and the **only** way a screen learns who the
user is. Never read identity from a client-side session:

```json
{
  "user": { "id": "...", "name": null, "email": "merchant@example.com" },
  "org": { "...": "Organization, above" },
  "role": "owner",
  "storeIds": "all",
  "entitlements": { "...": "§17 Entitlements — mirrors org.entitlements" }
}
```

`401` when unauthenticated: `{ "error": { "code": "UNAUTHENTICATED", "message": "..." } }`. The
dashboard treats that as "redirect to sign-in", not as an error state.

### Auth requirements

Merchant accounts are now a confirmed requirement, so this is a real auth surface, not a shim:

- **Sign-up, sign-in, sign-out, password reset, email verification**, and session refresh come from
  **Supabase Auth** (D3), never hand-rolled credential storage.
- **Auth mutations run server-side only** (D30). The routes above are Markii's own origin, using
  Supabase's `createServerClient`; the browser never calls Supabase Auth and no
  `createBrowserClient` exists in the dashboard. This is not a style preference: a cookie set from
  `document.cookie` **cannot be `HttpOnly`**, so a browser-side sign-in silently fails the rule
  below while appearing to satisfy it.
- **Sessions** are httpOnly, secure, SameSite cookies, written by the server. Never store tokens in
  `localStorage` — the storefronts run custom merchant code, and any XSS there must not reach an
  admin session. Refresh happens in `proxy.ts`, not in the client.
- **MFA** available on all plans; enforceable org-wide by an Owner. SSO/SAML is a later
  enterprise-tier concern, but the role model should not foreclose it.
- **A user may belong to multiple orgs** (agencies build stores for clients) — the session carries
  an active org, switchable, and every request derives scope from it.
- **Programmatic access** uses scoped tokens with an explicit role, never a user's session cookie.
  Same permission checks, same audit log; this is what MCP clients and CI use (§22).

Storefront **customer** accounts (§18.3) are a separate identity domain — different users,
different sessions, different store scope — but **share one Supabase project with staff** (D32), so
`auth.users` stays joinable. Because they no longer get separate token audiences for free, three
things are binding: authorization always resolves through a membership/`customers` lookup and never
`auth.getUser()` alone; session cookies are host-only, never scoped to the parent domain; and
`user_kind` is explicit on the user record rather than inferred.

**Rules.** Every §1–15 route gains implicit org scoping from the session — never accept `orgId`
from the client. Role checks are enforced **server-side**; the UI role model mirrors but never
substitutes for it. Audit every mutation with actor identity, including agent and token callers.
Never return an invitation as "delivered" unless a mail provider actually accepted it.

---

### Closing an account — `org.close`, `org.reopen` ✅ LIVE (D70, migration 0067, applied)

Both are registry actions (`POST /api/actions/…`, no input) and belong to **the owner alone**: any other person, role or
token gets `403`, a dry run included.

- **`org.close`** (`high`, step-up; open on a billing hold) → `{ closed, eraseAt, impact }`. `impact` is `{ stores, products,
  customers, orders, renewingMemberships, planEndsAt, managedPayments }`, and `?dryRun=1` returns it without closing
  anything. Every store goes offline, renewing memberships pause at Stripe, and the Markii plan is set to end with its
  period, unrefunded. If Stripe does not answer about the plan, nothing is closed. The billing address and the owner are
  emailed the date.
- **`org.reopen`** → `{ reopened, standing, planEndsAt }`, until `eraseAt`; `409` after it. Stores and memberships come back
  as they were. A plan still ends at `planEndsAt` unless kept with `billing.setCancellation`.

While closed, `standing.state` is `closed` with `since` and `eraseAt`, and writes answer **`403 ACCOUNT_CLOSED`**. Reads work,
and so does what a billing hold leaves open: payouts, team changes, revoking keys, and `store.export` (newly open on a
billing hold too). `billing.changePlan` is refused.

After 30 days a nightly job (§25) deletes everything, including the sign-ins of people and shoppers who belong to nothing
else on Markii. **Kept**: an emptied organization row, Markii's own records of sales amounts and fees, Stripe event ids with
their contents removed, and themes other merchants bought a licence for. `lib/account/erasure.ts` lists every kept table with
its reason, and a unit test fails for a new table nobody has decided about.

## 17. Billing, plans, metering, threshold fees — ✅ LIVE · Phase B

Full model in **`docs/PRICING.md`**. Processor: Stripe Billing (subscriptions) + Stripe Connect
(merchant payouts). Markii never holds merchant funds.

**✅ LIVE — everything that does not need Stripe.** The `UsageRecord` ledger (shipped with checkout,
because it cannot be derived later), the **threshold fee engine** (`lib/billing/fees.ts`), the
**meter** (`GET /api/billing/usage`), the plan catalog, entitlements, and **period close** into an
immutable `fee_assessments` ledger with a reconciliation check.

**✅ LIVE — subscription billing.** Subscriptions, plan changes with a Stripe-computed proration
preview, payment methods, cancellation at period end, and invoice history. Built on **Markii's own
platform account** — never a `Stripe-Account` header, because this is the opposite direction of
money from §18.4 (D4).

Three rules this half is built around:

- **Entitlements move only when Stripe says a subscription is paid.** `statusGrantsPlan`
  (`lib/billing/mirror.ts`) grants on `active`, `trialing`, and `past_due` — the last because
  Stripe's dunning retries for days and a first decline should not take a storefront offline. It
  refuses on `incomplete`, which is the free-upgrade hole the old `503` existed to protect: a
  subscription whose first invoice was never paid.
- **A price is refused when Stripe disagrees with the plan table.** `resolvePrice` compares Stripe's
  `unit_amount` against `lib/plans.ts` and fails the change rather than billing an amount the
  merchant was never shown. Note that `annualPerMonthMinor` is a **per-month** figure, so a yearly
  price is twelve of them.
- **One derivation of "what Stripe says".** The action and the webhook both write through
  `mirrorSubscription`, so they cannot disagree about what a status grants.

**✅ LIVE 2026-12-22 — the sales fee, from each sale (D59; migration 0062, applied).** Above the threshold,
Markii's fee comes out of each card payment, from the merchant's payout; the shopper's price does not
move. The rules are in `docs/PRICING.md` §4.6.

- **`GET /api/billing/usage`** gained `feeCollection` (`per_sale` \| `invoice`) and
  `feeTakenThisPeriodMinor`, what really came out of this period's sales. It can be below
  `feeAccruedMinor`, the formula over the whole period.
- **Assessments** gained `takenAtSaleMinor`. `feeMinor` is now what is **left to invoice**, so it is
  usually 0; show both.
- **An order that carried a fee** has an internal timeline note explaining it.
- **`GET /api/billing/subscription`** gained `feeCollection` and `enterpriseTerms`. `planId` may be
  `enterprise`, here and on every type that carries one; `GET /api/billing/plans` still lists the
  three published plans only.
- **`POST /api/actions/billing.setFeeCollection`** `{ collection }` — `invoice` answers `409` off
  Enterprise. `medium`, undoable, `billing.write`, org-wide.
- **Enterprise** is bought like any plan, `POST /api/billing/subscription` with
  `{ planId: "enterprise", interval: "month" }`, once an operator has recorded the terms (§26). Before
  that `409`; `year` answers `400`.

**✅ LIVE — invoicing the fee monthly**, for Enterprise merchants who chose it and for sales from before
D59. `billing.invoiceAssessments` turns a closed assessment into a
Stripe **invoice item**, which rides onto the merchant's next subscription invoice as a named line
showing its own arithmetic. An item, not a separate invoice: one relationship, one invoice, one
dunning path.

The refusals are the design (`assessmentBillable`). It will not bill an assessment twice, will not
raise a zero-fee line, will not bill a period closed in another currency (none since D134), and — most
importantly — **will not create an item for an org with no active subscription**, because a pending
invoice item with nothing to ride on is never billed, never expires, and later attaches to whatever
invoice eventually appears.

**A run that stops accounts for what it did not do** (2026-09-07). It still halts at the first
Stripe failure rather than working down the list — the next call would fail identically, and a
partial run reporting "3 billed, 7 failed" invites a re-run that has to reason about which is which.
What was wrong is that the untried assessments then appeared in **neither `billed` nor `skipped`**,
so an operator reading `3 billed, 1 skipped` against ten outstanding periods could not see that six
were never attempted. They are now named in `skipped` with that reason. Nothing more is attempted;
only the report is honest. This is the same silent no-op the explicit-`assessmentIds` accounting
already prevented on the *input* side, arriving through the output.

**A zero-fee settle is audited too** (2026-09-07). Owing nothing still writes `invoiced` on the row,
and that path recorded no field-level diff — so `GET /api/org/audit` showed an invocation that
changed rows without saying which, on exactly the surface a merchant reads to find out what happened
to a billing period. It now records the same `invoiced: false → true` change the charged path does.

`billingStatus.charging` on `GET /api/billing/usage` is now **per merchant, not per deployment**:
true only for an org whose subscription can actually carry the line. That is the same rule that made
it `false` when only a credential existed — it reports the capability, never the environment.

**This is now scheduled — see §25.** Period close and invoicing run monthly via
`GET /api/cron/billing` (`0 3 1 * *`, `vercel.json`), which invokes `billing.closePeriod` and then
`billing.invoiceAssessments` per org. Both remain individually invocable; the sweep adds a caller,
not a second code path. **It runs only where `CRON_SECRET` is set** — unset, the endpoint answers
503 and nothing is ever billed, which is the honest failure rather than an endpoint that hands out
`system` actors to anyone who finds it.

**Chargeback Assist is sold as a second line on the plan's own subscription** (D166): $19.99 a month, or twelve of those at once on a
yearly plan (`ADD_ON_MONTHLY_MINOR`, `lib/plans.ts`). One invoice, one card, one dunning path. Scale and Enterprise include it.

- **Paid for now or not added.** The days left of the period are charged at once (`always_invoice`), and a refused card undoes the change
  (`error_if_incomplete`): `409` with `details.reason: "card_refused"`. A card whose bank asks for a check on every payment cannot buy it this way.
- **The plan's line is found by its lookup key, never by its place**: `toSnapshot` gives `itemId` and `addOnItems`.
- **A plan change carries it**: onto a plan that includes it the line is dropped, and from month to year it is billed yearly too.
- `organizations.addOnChargebackAssist` is written only by the mirror: the line is there and the subscription grants its plan.
- **It is on sale where its Stripe Prices exist** (`pnpm stripe:prices --apply`); until then `availability.code` is `not_on_sale`.

**Agent Ops is not sold**: the agents are part of every plan (D47), so it answers `409`.

```ts
interface Entitlements {           // gate features on THIS, never on plan name
  storeLimit: number; staffSeatLimit: number | null;
  gmvThresholdMinor: number;       // annual threshold in billing currency minor units
  overageRateBps: number;          // e.g. 50 = 0.50%
  addOns: { agentOps: boolean; chargebackAssist: boolean };
}

interface Subscription {
  planId: "starter" | "growth" | "scale" | "enterprise";
  interval: "month" | "year";
  // Stored verbatim from Stripe, so wider than the five worth rendering:
  // `incomplete` | `incomplete_expired` | `paused` also occur.
  status: "trialing" | "active" | "past_due" | "canceled" | "unpaid" | string;
  currentPeriodStart: string; currentPeriodEnd: string;   // Stripe's period, NOT the metering period
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  paymentMethod: { brand: string; last4: string; expMonth: number; expYear: number } | null;
  // Whether this subscription actually grants the plan. Stated rather than
  // inferred: a subscription can exist and grant nothing (`incomplete`), and a
  // screen equating "has a subscription" with "is on the plan" would show a
  // merchant a tier nobody is charging them for.
  entitlesPlan: boolean;
}

interface UsageRecord {            // immutable; written at event time, never derived later
  id: string; orgId: string; storeId: number; orderId: number;
  type: "sale" | "refund" | "chargeback_lost";
  amountMinor: number; currency: string;          // original
  convertedMinor: number | null;                  // US cents at the day's rate; null when there is none (D134)
  fxRate: number | null;                          // how much of `currency` one US dollar bought
  feeMinor: number | null; feeConvertedMinor: number | null; // the fee, and the same in US cents
  environment: "test" | "production";             // test NEVER counts
  occurredAt: string;
}
```

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/billing/plans` | ✅ Public plan catalog + prices, and `aiTokensPerMonth` `{ haiku, sonnet, opus }`: one allowance as each model's tokens, not three (D119). Competitor comparisons are **data with a `verifiedAt`**, never hardcoded copy |
| `GET` | `/api/billing/subscription` | ✅ Current subscription + entitlements, **plus `standing`** (D45): `subscribed` · `trialing` (with `endsAt`, `daysLeft`) · **`past_due` (with `dunning`, D10 — 2026-09-14)** · `expired` · `ungated`. Reads the mirror, not Stripe — except the card, fetched live because a card removed in Stripe's portal emits no reliable event. **Since 2026-09-13 also `billingAddress` and `tax`** (G3, below) |
| `POST` | `/api/billing/subscription` | ✅ Create/change plan. **Returns Stripe's proration preview and writes nothing unless `confirm: true`.** Resolves the stored subscription against Stripe first, so an `incomplete` one is **reopened** (`resumed: true`, same invoice, no second charge) and an expired or missing one is cleared and replaced. Delegates to `billing.changePlan` (§22) |
| `DELETE` | `/api/billing/subscription` | ✅ Cancel at period end — never immediately **when there is paid access to protect**. A subscription that granted nothing (`incomplete`, expired, or gone from Stripe) is *discarded* outright instead and answers `discarded: true`; there is no paid period to run out. Delegates to `billing.setCancellation` |
| `GET` | `/api/billing/usage` | ✅ **The threshold meter** — see below |
| `GET` | `/api/billing/invoices` | ✅ Stripe invoices **and** the assessment ledger, under separate keys. Each assessment carries `invoiced`, `invoicedAt`, and `stripeInvoiceItemId` — a null item id on an invoiced row means *settled, nothing owed*, which `invoiced` alone cannot express |
| `GET` | `/api/billing/invoices/:id` | ✅ One invoice, line-itemized. **The id is caller-supplied and `in_…` is a shared namespace**, so the invoice's customer is checked against the org's own and a mismatch answers `404`, not `403` — "forbidden" would confirm it exists. Threshold-fee lines carry the assessment that produced them |
| `POST` | `/api/actions/billing.closePeriod` | ✅ Freeze a **finished** period into an assessment. Measures only. Refuses a period that has not ended — closing a live month freezes a partial one, and idempotency then means the rest is never assessed |
| `POST` | `/api/actions/billing.invoiceAssessments` | ✅ Bill closed assessments onto the next subscription invoice. `?dryRun=1` shows what would be charged and why. **Every id is answered for, on both sides**: already-billed and unknown ids in an explicit `assessmentIds` list come back in `skipped` with a reason, and when a Stripe failure stops the run the assessments it never reached are named there too rather than silently vanishing |
| `POST` | `/api/billing/payment-method` | ✅ Stripe SetupIntent client secret, cards only (D101); card data never touches Markii. Must be followed by `billing.setDefaultPaymentMethod` or the card is attached but not charged |
| `POST` | `/api/actions/billing.updateBillingAddress` | ✅ **2026-09-13 (G3).** `{ address: { line1, line2?, city?, state?, postalCode, country } }` — where Markii invoices the org. Written to the merchant's Stripe Customer in the same call, and if a subscription is live, switches `automatic_tax` on from the next invoice. `state` required for US/CA. Medium risk, no step-up, **undoable back to a previous address only** — an org that had none cannot be put back to none |
| `GET` | `/api/billing/addons/:addon` | ✅ `{ entitled, includedInPlan, purchased, pricing, availability }`. `pricing` has `interval` and `renewalMinor`, billed as often as the plan is, before tax. `availability.code`: `available`, `bought`, `included`, `plan_needed`, `not_on_sale`, and `not_sold` for Agent Ops |
| `POST` | `/api/billing/addons/chargebackAssist` | ✅ `billing.buyAddOn` (D166): **high, step-up**. Without `confirm: true` it answers `preview` (charged today, from Stripe) and `renewal`. `409` with `details.reason`: `included`, `plan_needed`, `payment_due`, `plan_ending`, `card_refused` |
| `DELETE` | `/api/billing/addons/chargebackAssist` | ✅ `billing.removeAddOn`, medium. Stops at once; the unused days come off the next invoice |
| `POST` | `/api/webhooks/stripe` | ✅ LIVE — signature-verified, idempotent, retry-safe. Handles Connect account state, `payment_intent.*`, refunds, **and Markii's own `customer.subscription.*` / `invoice.*`** (see below) |

### Dunning — ✅ LIVE 2026-09-14 (D10)

What happens between a failed renewal and a lost merchant. **The storefront is the last thing to
go**, a month after the card failed; what restricts first is growth on the unpaid plan.

| Day | `dunning.step` | Held |
|---|---|---|
| 0 | `grace` | Nothing. Banner on every dashboard page + email |
| 7 | `restricted_growth` | `POST /api/sites`, going live (`PATCH` status → `live`, `/deploy`), `POST /api/org/tokens` |
| 14 | `restricted_writes` | Every mutation except `billing.*`, `payments.openManagedSession` (§8) and `storefront.revokeKey` (§23) — REST and registry alike, the trial-hold shape |
| 30 | `suspended` | The storefront stops serving and selling; membership renewals and downloads halt with it |

**Derived, never stored.** `organizations.past_due_since` is written once by the subscription
mirror on the transition into `past_due` and cleared by any status that grants or by a
cancellation; the step is computed from it and the clock on every request, so it moves at the right
second whether or not any job ran. A redelivered `past_due` event keeps the value rather than
rewriting it. **`unpaid` — Stripe giving up — stays on the same clock**: the plan drops to the floor
(entitlements) but standing stays on the ladder, so the storefront is not taken down on Stripe's
schedule. The Stripe dashboard's final action for failed payments should be **mark unpaid**, not
cancel, so the subscription object survives and a payment restores access without a new one.

Refusals are `402 PAYMENT_PAST_DUE` — its own code beside `TRIAL_ENDED`, because the fix is
"update the card", not "choose a plan", and a screen reacting to the trial code would sell a paying
merchant the plan they have. `details` carries `dunningStep`, `since` and `nextStepAt`. Reads are
never held; `billing.*` and `/api/billing/` are never held; revoking a token or removing staff is
never held.

`standing` on `GET /api/me` and `GET /api/billing/subscription`:

```ts
{ state: "past_due", message: string,
  dunning: { step, since, day, nextStep, nextStepAt, holds: { growth, writes, storefront } } }
```

**Emails: Markii's own, days 0, 7 and 13** — the last one the day *before* writes are held. Sent
from `markii.shop` via Resend by the daily 09:00 cron (§25), claimed in `dunning_notices` per
episode and step so each goes once. **Stripe's own failed-payment emails should be off** for the
platform account, or the merchant is mailed twice. Like every cron here it enforces nothing: a
broken job loses a warning, never a store.

**Threshold fees on a lapsed subscription are written off.** A fee item rides on the next
subscription invoice; if the subscription ends unpaid, that month's fee is never billed. One
invoice, one dunning path — a second collection for a small fee from someone whose card already
failed is not worth a second path.

### Sales tax on Markii's own subscription — ✅ LIVE 2026-09-13 (G3)

**Stripe Tax, on the platform account, no `Stripe-Account` header** — the opposite direction of money
from §18.6, where the merchant is the seller. Here Markii is the seller and the merchant is the
customer, and Stripe decides what is owed from the **Customer's address**, so nothing is taxed until
the merchant supplies one.

Two facts decide it and are reported apart in `tax` on `GET /api/billing/subscription` and on every
`billing.changePlan` result:

```ts
type PlatformTax = {
  applied: boolean;
  reason: "active" | "no_billing_address" | "tax_not_active" | "billing_not_configured";
  message: string;          // one merchant-facing sentence
  settingsError?: string | null;  // set when Stripe's tax-settings read itself failed
};
```

**Render the reason, not the boolean.** `no_billing_address` is a form the merchant fills in;
`tax_not_active` is a switch in Markii's Stripe dashboard and nothing the merchant can do. One flag
would send the wrong person to fix it.

**A subscription without an address is created untaxed and says so, not refused.** Refusing would
take plan purchase away from every merchant until the address form ships. When the address arrives
later, `billing.updateBillingAddress` writes it to the Customer and enables `automatic_tax` on the
live subscription from the next invoice; nothing already invoiced is re-taxed.

**The preview shows the tax.** With an address on file, a first-subscription preview is computed by
Stripe against that address (`create_preview` with `customer_details`, creating no Customer) rather
than locally, so `amountDueMinor` is what will be charged. `PlanChangePreview` carries `taxMinor`
(the tax inside the amount) and `taxStatus`: `complete` means a location resolved and rates applied
— **possibly at 0%**, which is what an address in a jurisdiction Markii holds no registration for
produces (`taxability_reason: not_collecting`); `requires_location_inputs` means the address did not
resolve and the amount is untaxed. Do not merge those two on a $0 line.

Stripe Tax is **active on the platform test account** (verified 2026-09-13; `GET /v1/tax/settings`).
Registrations are Markii's own obligation (G3: register as nexus thresholds are crossed) and are not
read here — with none, every calculation is a legitimate zero, the same trap §18.6 documents for
merchants. Opt-in proof against real Stripe: `tests/integration/stripe-platform-tax.test.ts`
(`MARKII_STRIPE_TESTS=1`).

### `POST /api/webhooks/stripe` — ✅ LIVE (unauthenticated, signature-verified)

Built **ahead of** the routes it will feed, because an event dropped while a handler was missing is
never redelivered.

**Both directions of money are handled, and they are handled apart.** Handlers exist for the card
rail (the merchant's money, on the merchant's account) and for Markii's own subscriptions (Markii's
money, on the platform account):

| Event | What it does |
|---|---|
| `account.updated` | Writes `chargesEnabled`, `payoutsEnabled`, and `requirements.currently_due` onto the merchant's integration row. A change that would switch cards on or off is read back from Stripe first, and emailed (D139) |
| `account.application.deauthorized` | Turns the card rail off the moment a merchant revokes access from their own dashboard, and emails every organization with members still renewing on that account (D138) |
| `payment_intent.succeeded` | **The authoritative completion signal** — completes the checkout idempotently, whether or not the shopper's browser ever came back. Re-checks the amount against the frozen quote |
| `payment_intent.payment_failed` | **Changes nothing (D96)**: one card was declined, and the same payment can still be made with another. The checkout and its stock hold run out by themselves. **A bank payment on its way ends here (D169)**, once Stripe confirms it was not paid. Optional: the hourly job finds out too |
| `payment_intent.processing` | **D169.** Keeps the stock for a bank payment on its way (§18.4). Optional, for the same reason |
| `payment_intent.canceled` | Releases the stock reservation. The expiry sweep is a backstop, not the mechanism |
| `charge.refunded` | Detects a charge refunded **outside** Markii (from the merchant's own dashboard) and flags the gap on the order timeline and by email (D84). Deliberately writes no refund row — see §18.7. A **membership payment** has no order to flag, so its share comes straight off net sales (2026-12-22) |
| `charge.dispute.created` · `charge.dispute.updated` | **2026-12-25, D76.** Copies the dispute to `disputes`, notes it on the order's timeline, and emails the merchant when a reply is due (§20) |
| `charge.dispute.closed` | Records how it ended, as above. **2026-12-22:** moves money only on a dispute that was **lost**: returns Markii's sales fee, takes the sale off net sales (`chargeback_lost`), and adds an internal `note` to the order timeline with `data: { disputeId, lostMinor, netSalesReversedMinor }`. Won, withdrawn and inquiry-only disputes change nothing, and neither does one still open. Stock, downloads and memberships are left for the merchant. **The live Connect endpoint must be subscribed to it** — `pnpm stripe:webhooks` reports it if not |
| `charge.refund.updated` | A previously `pending` refund that failed. Flags it on the timeline and by email (D84); never silently reverses the refund record |
| `customer.subscription.created` · `.updated` | **The authoritative signal for what a merchant is entitled to.** Mirrors Stripe onto the org through `mirrorSubscription` |
| `customer.subscription.deleted` | Drops the org to the floor plan and clears the subscription id. **The only place a merchant loses access** — never when they click cancel |

> **`incomplete_expired` never arrives as a `deleted`.** Stripe expires an unpaid first invoice
> after 23 hours by *updating* the subscription, so the mirror keeps the id and nothing here clears
> it. That is by design — this endpoint must not invent a deletion Stripe did not send — but it means
> **the stored id can outlive the subscription**, and every caller that acts on one must resolve it
> against Stripe rather than trust it. `billing.changePlan` and `billing.setCancellation` do
> (`classifySubscription` in `lib/billing/stripe-billing.ts`); before they did, an org holding an
> expired subscription could neither subscribe nor cancel from any screen.
| `invoice.payment_failed` · `invoice.payment_action_required`, **on a connected account** | **2026-12-25, D73.** A member's renewal was not paid: marks the membership and tells the member and the merchant, once per invoice (§18.9). Moves no access |
| `customer.subscription.deleted`, **on a connected account** | **2026-12-25, D73.** The membership stops saying it renews (`renewalCanceledAt`). Access still runs to `endsAt`. Both are told when it ended unpaid |
| `invoice.paid` · `invoice.payment_failed` | Re-reads the subscription and mirrors it. `paid` is what turns an `incomplete` signup into a paying customer |

**The billing handlers refuse any event carrying a connected account** (`platformOnly`). A
merchant's own customers subscribing to a merchant's own products emit the same event types, and
acting on one would let a merchant rewrite their Markii entitlements from an account they control.
The separate signing secrets are the transport-level lock; this is the semantic one.

Two shapes moved in the pinned **2025-03-31** API version and are read accordingly: subscription
period bounds now live on the **item**, not the subscription, and an invoice's subscription is under
`parent.subscription_details`. Reading the old fields would silently store nulls and stop
reconciling.

Types not yet handled are listed in `EXPECTED_TYPES`, so an operator can see in
`stripe_webhook_events` which expected events are arriving and being parked rather than guessing
from Stripe's dashboard.

- **Two endpoints point here.** Connect delivers events for *merchants'* accounts as well as
  Markii's own. An event carrying `account` is a connected merchant's; one without it is the
  platform's. They are configured separately in Stripe with **separate signing secrets**, and the
  route **never falls back** from one secret to the other — sharing them would make an unverifiable
  event look verified.
- **The signature is the only authentication.** HMAC-SHA256 over `${timestamp}.${rawBody}`,
  compared in constant time, with a 5-minute tolerance so a captured event cannot be replayed
  forever. Hand-rolled over `node:crypto` (`lib/payments/stripe-webhook.ts`), matching the SigV4
  and SNS precedents. Multiple `v1` signatures are accepted, so a secret roll does not drop events.
- **Idempotent on Stripe's event id**, which is the primary key of `stripe_webhook_events`. A
  redelivery collides instead of running a handler twice — `invoice.paid` processed twice is a
  merchant charged twice. **The row is kept for good; what Stripe sent (`payload`) is emptied after
  90 days** (D77, §25). Nothing reads it after the event is handled except account erasure.
- **A redelivery finishes an event that was not finished** (D75, 2026-12-25). The row is claimed *before* the
  handler runs, so what a redelivery finds decides what happens: `processed` or `ignored` is a duplicate (`200`);
  `failed`, or `received` more than 10 minutes ago, is taken over and run again; `received` more recently is another
  delivery still at work, answered **`503` with `Retry-After`** so Stripe comes back. Until D75 every `received` row
  counted as a duplicate, so an event cut off part-way was lost, with whatever order it was for. Handlers are
  idempotent, so a second run is safe.
- **A payment for a different amount than its checkout makes no order**, and the merchant is emailed once
  (`checkout_sessions.payment_problem_at`). The same check runs hourly for payments whose event never came
  (`/api/cron/payments`, §25).
- **Status codes are chosen for Stripe's retry behaviour**, which is the opposite of the SES
  webhook's: missing secret → `503`, bad signature → `400`, duplicate → `200`, recognised but
  unhandled → `200` with the reason recorded, handler threw → **`500` so Stripe retries** over its
  three-day window.
- Every event is recorded with a status of `received` / `processed` / `ignored` / `failed`, and
  `ignored` and `failed` **must** carry a reason — enforced by a database check, because a decision
  with no reason recorded is indistinguishable from a handler that silently did nothing.

### `GET /api/billing/usage` — threshold meter

```json
{
  "currency": "USD",
  "yearNetSalesMinor": 4820000,
  "year": { "start": "2026-01-01T00:00:00.000Z", "end": "2027-01-01T00:00:00.000Z" },
  "yearAsOf": "2026-07-20T02:00:11.000Z",
  "thresholdMinor": 5000000,
  "overageRateBps": { "physical": 50, "digital": 150 },
  "byClass": [
    { "productClass": "physical", "yearNetSalesMinor": 4200000, "overageRateBps": 50,
      "periodNetSalesMinor": 400000, "billableThisPeriodMinor": 0,
      "feeAccruedMinor": 0, "projectedPeriodFeeMinor": null },
    { "productClass": "digital", "yearNetSalesMinor": 620000, "overageRateBps": 150,
      "periodNetSalesMinor": 120000, "billableThisPeriodMinor": 0,
      "feeAccruedMinor": 0, "projectedPeriodFeeMinor": null }
  ],
  "state": "approaching",
  "period": { "start": "2026-07-01", "end": "2026-07-31" },
  "periodNetSalesMinor": 520000,
  "billableThisPeriodMinor": 0,
  "feeAccruedMinor": 0,
  "feeCollection": "per_sale",
  "feeTakenThisPeriodMinor": 0,
  "projectedPeriodFeeMinor": null,
  "projectionBasis": null,
  "upgradeSuggestion": { "planId": "scale", "monthlyDeltaMinor": 10000,
                         "projectedAnnualSavingMinor": 42000 } | null,
  "processorFeesNote": "Charged by your payment provider and separate from Markii's sales fee. …",
  "dataSource": "production",
  "unconvertedRecordCount": 0,
  "unclassifiedRecordCount": 0
}
```

**Draw one meter, `yearNetSalesMinor` against `thresholdMinor` (D120).** Physical and digital count
toward the same threshold, from January 1 (UTC), so `byClass` has no position of its own: it says how
much of each was sold and what each rate adds. `feeAccruedMinor` is the sum of the two.

`unclassifiedRecordCount` counts sales metered before the two were told apart. They are inside
`yearNetSalesMinor`, and so count toward the threshold, but inside **neither** kind, so the parts
deliberately do not add to the total: no rate is guessed for them. Surface the gap the same way
`unconvertedRecordCount` is surfaced.

`upgradeSuggestion` appears only once a merchant is above the threshold, and is worked out on their
last 12 months of sales, because the year so far cannot say what a whole one costs.

**Contract rules.** `billableThisPeriodMinor` uses the marginal formula in `docs/PRICING.md` §4.3 —
only the slice above the threshold, never the whole period. Projections are always labeled as
projections and never presented as owed. Before a first sale exists, values are `null` and the UI
shows *not yet measured*, never `0`.
`upgradeSuggestion` is surfaced even when it lowers Markii's revenue.

**Two fields beyond the shape above**, both about being honest when the number is incomplete:

- `billingStatus: { charging, reason }` — false while Stripe is unwired, with the reason. The meter
  shows figures that look like a bill; it has to say they are not one.
- `unconvertedRecordCount` — sales in a currency the European Central Bank publishes no rate for (the UAE
  dirham, for one). **Everything here is in US dollars** (D134, `currency` is always `USD`): each sale's `convertedMinor`,
  worked out once at the latest daily rate. A sale with none is not counted and carries no fee. Summing them as zero would understate a merchant's
  threshold, so they are excluded **and counted**, making the gap visible rather than silent.

**The engine is exact and tested against the published example.** `lib/billing/fees.test.ts`
reproduces §4.3's worked case verbatim — Growth physical, $50k threshold at 0.5% (D39), enters at
$30k for the year, sells $60k → $40k billable, **$200**. (It used D1's $750k / 0.4% until 2026-10-17.) If that test ever fails, either the code or the published pricing is wrong.
Rounding is **half-even**: half-up would bias every fee upward by half a minor unit on average,
systematically in Markii's favour across every merchant and month.

`billable` is capped at the period's own sales and floored at zero. A refund-heavy period does not
produce a negative fee silently netted off. The share of a fee taken at the sale goes back with the
refund itself (`docs/PRICING.md` §4.6).

### Period close — `fee_assessments`

The meter recomputes from the ledger on every request, which is right for a live number. **What a
merchant was assessed must stop moving**, so closing a period freezes it with the inputs that
produced it (`workings`), the plan terms in force at close, and the record count. Closing is
idempotent on `(orgId, periodStart)` — a retried scheduler must not double-bill.

`reconcileAssessment()` recomputes a closed period and **reports drift without correcting it**. A
settled number that silently changes is worse than a wrong one somebody can see; drift means either
a late record (a §4.4 credit) or a bug, and both need a human.

**The nightly `t12_net_sales` rollup in §4.5 is built** (2026-09-08, `GET /api/cron/t12-rollup`,
§25) — this paragraph called it "deliberately not built" for six days afterwards. What made it safe
is what the earlier objection asked for: every row carries `computedAt`, the meter refuses anything
older than 26 hours, or from another year, and falls back to the exact sum, and `yearAsOf` on the usage read says which one
answered. A cron that stops costs a query, never correctness.

---

## 18. Commerce core — ✅ LIVE except gift cards (⛔ deferred, D33) · Phase C

The gap between "catalog" and "store". Everything here is prerequisite to a real shopper checking
out. Extends §4's Product.

### 18.1 Variants & inventory — ✅ partially LIVE

> **Live (2026-07-31).** Reads: `GET /api/products/:idOrSlug/variants` (matrix + option axes +
> ledger-derived levels), `GET /api/inventory/levels` (filters: `siteId`, `productId`, `locationId`,
> `lowStock`), `GET /api/locations`.
>
> **Writes go through the action registry (§22), not REST verbs** — `catalog.setProductOptions`,
> `catalog.updateVariant`, `inventory.adjust`, `inventory.createLocation`. There is deliberately no
> `POST /api/products/:id/variants`: a variant that does not correspond to an option combination has
> no coherent identity, so variants are created by regenerating the matrix.
>
> **Regeneration preserves.** Adding a value creates only the new combinations and keeps existing
> variants' price, SKU, and stock. Adding an option puts existing variants at its first value, and renaming
> one (same values, new name) keeps them.
>
> **Removing a value takes its variants off sale** (D105, migration 0079). They are archived, never deleted:
> a delete cascades away stock history and licence keys. The answer is `{ created, kept, removed: [{ id, title }],
> restored: [{ id, title }], stockCleared, withoutInitialValues }`. Nothing public lists or sells an archived
> variant; past orders, refunds and a checkout already at the payment step still use it; a cart holding one gets
> the `unavailable` issue with `cause: "option_gone"`. Putting the value back restores it with its price, SKU and stock.
> `GET /api/products/:idOrSlug/variants` lists them in `removed: [{ id, title, optionValues, removedAt }]`.
>
> **With no options left the product is sold as itself**, taking the lowest price its variants had, their stock added
> together (less what open checkouts hold), and whether they were taxed and shipped. If it is sold before the options
> return, the restored variants start at 0 and `stockCleared` is true.
>
> **Every store has a default location, "Main"** (D104), made with the store; there is one default per store.
> **A sale takes its units from the default if it has them all, else from another that does, else from several** (D108,
> `takeFrom`). `order_lines.locationId` is the one that gave the most. **A line that took from several has them all in `stockFrom`**
> (`[{ locationId, quantity }]`, null for one; D155, 2026-12-27; migration 0086, applied), as does each add-on, and a
> restocked refund or a cancellation puts each unit back where it came from, going on from the units returned before.
>
> **Locations are managed with four more actions** (D154, 2026-12-27), all needing `catalog.write`:
> - `inventory.renameLocation` `{ locationId, name }` and `inventory.setDefaultLocation` `{ locationId }`: low risk, undoable. A name
>   another location of the store has is `409`, on `inventory.createLocation` too. Changing the default moves no stock.
> - `inventory.moveStock` `{ fromLocationId, toLocationId, items: [{ variantId, quantity }] }`, up to 200 items: undoable, all or
>   nothing. Only units no checkout holds: more is `409` with `details: { variantId, available }`.
> - `inventory.removeLocation` `{ locationId, moveStockToLocationId? }` → `{ id, name, unitsMoved, movedToLocationId }`: not undoable.
>   `409` for the default, for one a checkout is holding stock at (`details.held`), and for one with stock when nowhere is named
>   (`details: { units, variants }`): ask where it goes and send it again.
>
> **A removed location is archived, never deleted.** `GET /api/locations` and stock levels leave it out; past orders and the
> stock history still name it. A unit returned to one goes to the default.
> `initialValues[].stock` is opening stock there, for variants the call creates.
>
> Levels are always summed from the ledger, never stored. Still planned: `PATCH`/`DELETE
> /api/variants/:id` as REST aliases, and multi-location committed-stock flows (which arrive with
> checkout, §18.4).

### 18.1 Variants & inventory

```ts
interface ProductOption { name: string; position: number; values: string[] }   // Size, Color

interface Variant {
  id: number; productId: number;
  title: string;                   // "Navy / L"
  optionValues: Record<string, string>;
  sku: string | null; barcode: string | null;
  priceMinor: number; compareAtMinor: number | null; costMinor: number | null;
  weightGrams: number | null;
  requiresShipping: boolean; taxable: boolean; taxCode: string | null;
  imageId: string | null;
  inventoryPolicy: "deny" | "continue";   // sell past zero?
  inventoryLevels: { locationId: number; available: number; committed: number }[];
  position: number;
}
```

| Method | Route |
|---|---|
| `GET`/`POST` | `/api/products/:id/variants` |
| `PATCH`/`DELETE` | `/api/variants/:id` |
| `POST` | `/api/products/:id/options` — regenerates the variant matrix |
| `GET`/`POST` | `/api/locations` — inventory locations |
| `POST` | `/api/inventory/adjust` — `{ variantId, locationId, delta, reason }`, appends a ledger entry |
| `GET` | `/api/inventory/levels` — filter by location/variant/low-stock |

**`GET /api/inventory/levels` answers for the whole catalog** (2026-12-26, D123): `{ items, page, limit, total }`. `lowStock`
is applied before paging, lowest first, and leaves out stock that is not counted. **A product with no variants is a row too**,
with `variantId: null`, `title: null`, `levels: []` and the product's own number as `totalAvailable`. It is in no location,
so `locationId` leaves it out. Until then it filtered one page of variants, so the lowest stock in a large catalog could be
missing and simple products always were.

Inventory is an **append-only ledger**, not a mutable integer — reconciliation and audit depend on
it, and so does the Agent Ops undo path.

### 18.2 Collections — ✅ LIVE

> **Live (2026-07-31).** Reads: `GET /api/collections`, `GET /api/collections/:idOrHandle`.
> **Storefront pages live 2026-09-14** — `/collections` and `/collections/{handle}` (§23). Until then
> `publishedAt` gated nothing, because nothing rendered a collection to gate.
> Writes via §22 actions: `catalog.createCollection`, `catalog.updateCollection`,
> `catalog.setCollectionProducts`, `catalog.deleteCollection`.
>
> **Rule fields are narrower than the type below.** Products carry no `tag`, `vendor`, or `type`
> column, so rules on those fields are **rejected with an explanatory error** rather than accepted
> and silently matching nothing. Supported today: `title`, `price`, `stock`, `sku`. **`stock` is the
> storefront's number** (2026-12-12): the variants' ledger stock for a product with variants, not the
> stored counter they never move, and a product that is not counted (`trackStock: false`) has more than any rule asks for — so `stock gt 0` drops a sold-out product and picks up a restocked one
> with no edit. A variant sold past zero still counts as 0 there. Numeric fields
> take `eq`/`gt`/`lt`; text fields take `eq`/`contains`/`starts_with` — a mismatched pair is also
> refused. The other three become available when the product model grows those fields.
>
> **Automated membership resolves at read time, never materialised.** A cached membership goes stale
> the moment a price or stock level changes, and an "Under £20" collection listing a £30 product is
> a worse failure than a slower query. Verified: repricing a product removes it from the collection
> on the next read.
>
> A rule set with no usable rules yields an **empty** collection, never the whole catalog — widening
> is the dangerous direction to fail in. `setCollectionProducts` is refused on automated collections,
> and deleting a collection leaves its products untouched.
>
> **`sortOrder`** (2026-12-26, D111). `best_selling` ranks by units sold at that store over all time, less those
> refunded, with add-ons counted as the products they are. Unpaid, cancelled and x402 orders do not count, nor do
> memberships that renew, which make no order. What has not sold comes last, newest first. Every order but `manual`
> applies to a hand-picked collection too; `manual` is the order they were picked in, or for a rule-based one, oldest first.

### 18.2 Collections

```ts
interface Collection {
  id: number; storeId: number; title: string; handle: string;
  description: string | null; imageUrl: string | null;
  type: "manual" | "automated";
  rules?: { field: "title"|"tag"|"price"|"stock"|"vendor"|"type";
            op: "eq"|"contains"|"gt"|"lt"|"starts_with"; value: string }[];
  rulesMatch?: "all" | "any";
  sortOrder: "manual" | "best_selling" | "price_asc" | "price_desc" | "created_desc";
  productCount: number; publishedAt: string | null;
}
```

`GET`/`POST` `/api/collections`, `GET`/`PATCH`/`DELETE` `/api/collections/:idOrHandle`,
`POST /api/collections/:id/products` (manual membership + reorder).
Collections coexist with the existing §3 categories: **categories are catalog taxonomy, collections
are merchandising.** Do not merge them; do document the distinction in the UI.

### 18.3 Customers — ✅ LIVE (records; shopper *login* is separate)

> **Live (2026-07-31).** Reads: `GET /api/customers`, `GET /api/customers/:id`,
> `GET /api/customers/:id/orders`, `GET /api/customers/:id/memberships` (§18.9). Writes via §22
> actions: `customers.create`, `customers.update`, `customers.addAddress`, `customers.updateAddress`,
> `customers.deleteAddress`, `customers.delete`.
>
> **Saved addresses** (2026-12-26, D112). `updateAddress` takes `customerId`, `addressId` and any of the fields; what is left
> out stays, `null` clears an optional one, and `isDefault: true` takes it off the others. An unknown country or state
> is `400`. Neither touches a past order (`orders.updateContact` does). Neither can be undone: the audit log keeps which
> fields changed, never the address.
>
> **Frontend:** `/dashboard/customers` and `/dashboard/customers/:id` (2026-08-03) — list with
> search and store filter, detail with memberships, orders, and addresses.
>
> **A customer record is not a login.** Guest checkout creates a customer with no `authUserId`; an
> account links one later. `customers.authUserId` points at `auth.users` (D32 — one project) with no
> foreign key, since that schema belongs to `supabase_auth_admin`.
>
> **Shopper login is ✅ LIVE as of 2026-08-03** (D34) — it landed with membership gating, which
> could not be enforced without it. Routes and the identity rules are in **§18.9**.
>
> **Everyone who buys has a record** (D113, 2026-12-26; migration 0080 adds past guests). A guest order makes one for its email
> address, inside the order's transaction (`recordGuest`, `lib/commerce/guest-customers.ts`), with no name and no marketing
> consent. **The order keeps `customerId: null`**, which says nobody was signed in. `ordersCount`, `spent`, the export and
> `GET /api/customers/:id/orders` count a customer's guest orders by address, so anything new about "this customer's orders" goes
> through `orderIdsOf` or `guestOrderOf`, never `customerId` alone. Until then only guests who bought a membership had one.
>
> **Linking a guest record requires a confirmed address.** Guest rows carry order history, so
> attaching one to whoever signs up with that email would let anybody claim a stranger's orders. An
> unconfirmed shopper gets a session but no linkage, and `accountLinked: false` says so.
>
> **D32's `user_kind` is enforced from here on.** It lives in **`app_metadata`**, not
> `user_metadata` — the latter is user-writable, so a shopper could otherwise promote themselves by
> calling `updateUser`. Verified: a `customer`-kind user **with a valid owner staff row** still gets
> `401` from `/api/me` and every data route.
>
> **PII (§18.3).** Marketing consent defaults off, is timestamped on grant, and its timestamp is
> **cleared on withdrawal** — a stale one would misrepresent the record if produced as evidence.
> Customer actions carry `redactInput`, so emails, names, and phone numbers never reach the
> long-lived audit table; diffs record which field changed, not to what.
>
> **Erasure keeps the sale, not the person** (D100, 2026-12-26; `lib/commerce/erase-customer.ts`). `customers.delete`
> `{ customerId, keepOrderDetails? }` and `customers.eraseByOrder` `{ orderId, keepOrderDetails? }` (from an order whose buyer
> never signed in) are both `high` and not undoable. They match one store, by account or by email address in any case, and remove:
> the record, addresses and memberships (recurring ones are cancelled at Stripe first); email and address on carts and checkouts;
> the email, IP address and device on downloads; the address in the email log; and, unless `keepOrderDetails`, everything on past
> orders and their timelines but the items, money, dates, payment reference, country and state. An address in the audit log's
> `orders.*` rows goes too. `email_suppressions` and `form_blocklist` stay. Not reached: notes a merchant typed (only the email
> address comes out of those), form messages (`forms.deleteSubmission`), the shopper's sign-in, which other stores may share, and Stripe.
>
> They answer `{ renewalsEnded, orders, orderDetails: "removed" | "kept" }`, with `customerId` (null for a guest without a record)
> or, for `customers.delete`, `deleted` and `id`. **`409`**, with nothing removed, and `details.reason`:
> `details_still_needed` (an order has items to send, is owed licence keys or has an open dispute; `waiting[]` names up to five;
> `keepOrderDetails: true` goes through), `checking_out`, or `renewal_not_stopped`. `GET /api/orders/:id` has `customerErased`.
>
> `ordersCount` / `totalSpentMinor` are derived from **successful** orders only, never stored — a
> denormalised total drifts after the first refund.

### 18.3 Customers

`Customer { id, storeId, email, firstName, lastName, phone, addresses[], defaultAddressId,
acceptsMarketing, marketingConsentAt, tags[], note, ordersCount, spent[], totalSpentMinor, createdAt }`

`spent` is `{ currency, minor }[]`: what they paid, after refunds and without x402's test orders (D83), one amount per currency.
`ordersCount` still counts every completed order. **Show it, not
`totalSpentMinor`**, which adds currencies together and is right only when there is one.

The list filters by `siteId`, `q` (email or name), `acceptsMarketing`, and `from`/`to` on `createdAt`.

`GET`/`POST` `/api/customers`, `GET`/`PATCH`/`DELETE` `/api/customers/:id`,
`GET /api/customers/:id/orders`.

PII rules: never log or prompt-inject customer records; support export and deletion requests;
marketing consent is explicit, timestamped, and never defaulted on.

#### `customers.export` — ✅ LIVE (D82)

`POST /api/actions/customers.export` `{ siteId?, q?, from?, to?, tz? }` → `{ fileName, customers, csv }`, from the same filters
as the list (`lib/commerce/customer-list.ts`). **An action, not a `GET` like the orders export**, because every customer's
personal data in one file is what a stolen session would take first: `store.export` permission (owner and administrator),
`high`, step-up, so a token or agent can only dry-run it, and a dry run returns the count and no file. The audit row
says who and how many; it never holds the file or the search text. Open on a billing hold or a closed account, refused on a suspended one.

Columns: `id, created_at, store, email, first_name, last_name, phone, accepts_marketing, marketing_consent_at, tags,
orders, total_spent, currency`. A customer who paid in two currencies has both, in the same order: `1500; 12.50` and
`JPY; USD`. Private notes and addresses are left out. Guest buyers are in it (D113).

`400` when nothing matches, over 10,000 customers, or over about 3.5 MB (Vercel refuses a response over 4.5 MB). In
every Markii CSV, text that a spreadsheet would run as a formula gets an apostrophe in front (`lib/csv.ts`).

### 18.4 Cart & checkout ✅ LIVE — x402 rail and card rail (Stripe Connect direct charges; this heading said the card rail was PLANNED long after it shipped)

```ts
interface Cart {
  token: string; storeId: number;
  lines: { id: number; productId: number; variantId: number | null; title: string;
           quantity: number; unitPriceMinor: number; lineTotalMinor: number;
           addOns: { productId: number; name: string; unitPriceMinor: number;
                     mandatory: boolean }[];
           issues: LineIssue[] }[];
  customerId: number | null; email: string | null;
  discountCodes: string[];
  subtotalMinor: number;
  // Each component carries WHY it is what it is — see "Money components" below.
  discount: MoneyComponent; tax: MoneyComponent; shipping: MoneyComponent;
  totalMinor: number;
  totalState: "final" | "provisional";
  currency: string;
  shippingAddress: Address | null; shippingRateId: string | null;   // a rate id is a string; a number is refused
  status: "open" | "abandoned" | "converted";
  issues: LineIssue[];          // blocking; a cart with any of these cannot check out
  expiresAt: string;
}

type Address = { name?, line1, line2?, city, province?, postalCode?, country, phone? };   // saving one replaces it whole

type MoneyComponent = {
  amountMinor: number;
  state: "calculated" | "none" | "not_configured";
  note?: string;
};

type LineIssue =
  | { code: "price_changed"; wasMinor: number; nowMinor: number }
  | { code: "unavailable"; reason: string; cause: "removed" | "not_for_sale" | "option_gone" | "option_needed" | "currency_changed" }   // `reason` is English; word from `cause`
  | { code: "unavailable"; reason: string; cause: "add_on_currency"; addOnId: number }   // an add-on on it is in another currency
  | { code: "insufficient_stock"; available: number; requested: number; addOnId?: number }   // `addOnId`: that add-on ran out, not the item
  | { code: "add_on_option"; addOnId: number };   // comes in several options, none picked
```

**A product that comes in options needs one** (D90). Adding it without `variantId` answers `409` with `details.variants[{ id,
title }]`, unless there is only one, which is chosen. A line from before its product had options blocks checkout with
`cause: "option_needed"`. Each line also says **`grantsMembership`**: it, or an add-on on it, gives a one-time membership.

**A line is only ever charged in the cart's currency** (D126). If the product's currency has changed since, the line is
priced 0 with `cause: "currency_changed"` and blocks checkout. An add-on priced in another currency is never charged:
a required one, or an optional one already chosen, blocks checkout with `cause: "add_on_currency"` (D128), and an optional
one nobody chose is not offered.

**Required add-ons are on every line, chosen or not (fixed 2026-12-14).** A product's `mandatory`
add-ons are priced onto each of its lines at the add-on product's stored price, and `lineTotalMinor`
is `(unitPriceMinor + add-ons) × quantity`. They were documented that way and never charged:
`priceCart` loaded only add-ons named in `addOnIds`, which nothing sends, so a required one was looked
up, not found, and dropped. (No live product had one when this was fixed.) The line's `addOns` are named in the
cart's language, like its `title`; the order snapshot keeps the store's own names. The product page says
"Required add-on: {name} (+{price})" beside the button, its JSON-LD prices them into every offer (with
a `CompoundPriceSpecification` naming the parts), and `GET /api/products/{slug}` lists them (§23).
One reader, `addOnsFor` (`lib/storefront/add-ons.ts`), serves the page, the read API and the
x402 checkout.

**Optional add-ons can be chosen (2026-12-17, migration 0059).** `addOnIds` on `POST /api/cart` and
`PATCH /api/cart/:token` `add` names the optional ones; the cart keeps only ids the product lists as
optional, sorted and unique (`chosenAddOnIds` — an unlisted id is dropped, a required one is added
anyway). **A line is now one product, variant and choice of add-ons**: the same item with and without
gift wrap is two lines, and the same choice again raises the quantity. Migration 0059 widens the
`cart_lines_cart_item_uq` index to include `add_on_ids` — **apply it before this code deploys**, or a
second line for the same item with a different choice is refused by the old index. The product page offers
each as a checkbox ("Add {name} (+{price})", label `product.optionalAddOn`), the JSON-LD lists them as
`addOn` offers (`itemOffered.productID` = the id to send), and the read API as `optionalAddOns`. A
members-only product is never offered as an optional add-on — checkout checks access on add-ons and
would refuse the cart.

**A line's add-ons can be changed in the cart (2026-12-17).** Every priced line carries
`optionalAddOns[]` (`productId`, `name`, `unitPriceMinor`) — the optional add-ons it could carry,
chosen or not, by the same rule as the product page, named in the cart's language; a chosen one is
also in `addOns`. `PATCH /api/cart/:token` takes `setAddOns: { lineId, addOnIds }`, the line's whole
new choice (`[]` removes them all; normalised like `add`, so a required id changes nothing). If
another line of the same item already carries that choice **the two merge** — its quantity grows and
this line is deleted, so a client must re-read `lines` rather than keep the line id. The cart page
draws each as a checkbox under the line (label `cart.addOn`). Nothing priced moves except the add-ons
themselves, which are always charged at today's price.

**An add-on is a product that was sold (fixed 2026-12-22, `lib/commerce/add-ons.ts`).** It was charged
and nothing else: a shopper who ticked "Add the ebook" received no file. An add-on still has no order
line of its own — it is `order_lines.addOns` on the line it was bought with — but now:

- **It delivers.** Its files, one licence key per unit and any membership it grants are issued with the
  order, on that line, so refunding the line takes them back (§18.8, §18.9).
- **Its stock counts.** `products.stock` goes down with the sale and back up with a restocked refund.
  An add-on that is short is an `insufficient_stock` issue carrying `addOnId`; a sold-out optional one is
  no longer offered, and the x402 checkout answers `409` before the challenge.
- **Its money is metered in its own fee class** — an ebook added to a t-shirt is a digital sale
  (`docs/PRICING.md` §4.1). The fee quote, the sale and the refund share one split (`netSalesByClass`).
- **A renewing membership is never an add-on and has none.** It settles through its own Stripe
  subscription, so it would have been charged once and never renewed. It is left out wherever add-ons
  are read, required or not.

**An add-on that comes in options is sold as the one picked (2026-12-23, no migration).** It used to sell
at its product's own price with no variant recorded.

- **Naming a variant picks it.** `addOnVariantIds` — beside `addOnIds` on `POST /api/cart`, `PATCH` `add`
  and `setAddOns`, and `POST /api/checkout` — takes variant ids, for required and optional add-ons alike,
  and is enough to choose an optional one. A product with **one** variant needs no choice.
- **Several and none picked is refused, never guessed.** The cart line carries
  `{ code: "add_on_option"; addOnId }`, which blocks checkout; the x402 route answers `409` with
  `addOns[].variants` before the challenge.
- `variants?: { id, title, priceMinor, sellable }[]` is on every add-on with several options: the cart's
  `addOns` and `optionalAddOns`, and `requiredAddOns` / `optionalAddOns` on the read API, where
  `priceMinor` is then the cheapest option's and `priceMaxMinor?` the dearest's. The cart's `addOns` also
  carry `variantId`, and `name` includes the option ("Mug — L").
- **The variant is real everywhere after that**: its price, its stock (held during payment, taken on
  completion, returned to the same location by a restocked refund), its weight and shipping requirement,
  and files or keys kept for that variant.
- A line stores the choice in `cart_lines.add_on_ids` as `{ productId, variantId }` beside plain product
  ids, so two options of one add-on are two lines. Orders record `variantId` and `locationId` in
  `order_lines.addOns`.

**Routes are under the site tree, not `/api/storefront/*`.** On a storefront host `proxy.ts`
rewrites every path to `/_sites/{slug}/…`, so a platform-shaped path is unreachable from the store
the shopper is actually standing in. The slug therefore comes from the Host header, which also means
a cart can never be created against a different store than the one being browsed.

| Method | Route (storefront host) | Notes |
|---|---|---|
| `POST` | `/api/cart` | Create cart; optional first line |
| `GET`/`PATCH` | `/api/cart/:token` | Read; add / set-quantity (0 removes) / set a line's add-ons / set email + address |
| `POST` | `/api/cart/:token/discount` | Apply or remove a code (§18.5). A rejection says **why** |
| `POST` | `/api/cart/:token/shipping-rates` | Quote the merchant's rates for an address (§18.6) |
| `POST` | `/api/checkout/session` | Freeze the quote → reserve inventory → start payment on `rail` (`stripe` or `x402`; omitted, card, unless the store takes only x402 — D58) |
| `POST` | `/api/checkout/session/:id/complete` | Verify payment → Order → redemptions → **UsageRecord (§17)** |
| `GET`/`POST` | `/api/checkout` | The x402 one-shot (402 challenge → pay → present hash). **USD prices only** (2026-10-29): USDC is dollar-pegged and there is no FX source, so a product priced in any other currency answers `409` before a challenge is issued — it used to quote €19.99 as 19.99 USDC. `checkout/session` refuses the `x402` rail the same way (`409`, rail `unavailable`), and the product page's "Buy via agent" block and the cart's x402 option are hidden for such prices. **Variants (2026-12-13):** body/query takes `variantId`, required when the product has more than one variant — without it the answer is `409` listing each variant's `id`, `title` and `priceMinor`, and an unknown or foreign id is `404`. It charges **the variant's own price**, as `priceCart` does; it used to buy the first variant at the product's price. The product page's JSON-LD offers a variant product per variant (`AggregateOffer` → an `Offer` per variant, `identifier` = variant id; one variant is a single `Offer` at its price), on Markii and in the Next.js export alike. **Members-only products and recurring memberships are refused** (`409`) before the challenge — there is no signed-in shopper to check or renew; it used to sell both. **Required add-ons (2026-12-13)** are charged with every unit, priced and filtered exactly as `priceCart` does (the add-on product's stored price; a gone or disabled one is dropped), and recorded on the order line's `addOns` — this rail used to leave them out, so an agent paid less than a shopper. The `402` body carries a `quote { currency, quantity, unitPriceMinor, addOns[{ productId, name, unitPriceMinor, required }], totalMinor }` beside the x402 challenge, and the success response echoes `order.addOns`. **Optional add-ons (2026-12-17):** `addOnIds` in the body buys them; an id the product does not offer answers `409` with `addOns[{ productId, name, priceMinor, required }]` before any challenge |
| `GET` | `/api/search?q=…&limit=…&offset=…` | **Catalogue search (G6, ✅ LIVE 2026-09-13).** Postgres full-text over name, SKU and description with a substring fallback, best match first; enabled products only, gated ones flagged `membersOnly`. Advertised in `agent.md` and `llms.txt` so a buyer agent retrieves instead of crawling. `q` required (400 when empty — an empty list would read as an answer about the catalogue); `limit` clamped to 1–50, 20 by default. **`total` is how many match in all**, and `offset` asks for the rest (D148, 2026-12-27). Money as `priceMinor` + `currency`. Same query, same filters as the `/search` page |

**A cart with something to deliver needs a name, street, city and country before `checkout/session` opens** (D88): without
them it answers `409`. A rate is still quoted from less.

**A cart with a one-time membership needs an email address or a signed-in shopper** (D89), or `checkout/session` answers `409`.
Its response carries `membershipHeldFor`: the address a guest's membership will wait for, else `null`.

**A total too small for a card answers `409`** with `details.reason: "amount_too_small"` (D143, 2026-12-27), worded in the shopper's
language. Stripe decides: about $0.50, and it depends on the currency the merchant is paid out in.

**A cart with nothing to pay becomes an order as `checkout/session` opens** (D96): a code for the whole price, or items
priced at zero. The answer is `201` with `status: "completed"`, `rail: "free"`, `orderId`, `orderNumber`, an empty `payment` and
`delivery` (as `/complete` returns it); there is nothing to complete. `orderId` is `null` on every other checkout. It works
whatever payments the store takes, `rail` is ignored, and it needs an email address (`409`). A code's limits are checked
again as the order is placed.

**Checkout refuses to open when learning who is buying raises the total** (D99): `409`, on both checkout routes. Until an email
address or a sign-in arrives, a discount limited per customer shows as applied, because nobody can say it was used. The address is
kept on the cart, so reading it gives the new total and why, and opening checkout again goes through at that price.

**`/complete` refuses a card checkout that expired or failed only after asking Stripe** (D96). One Stripe says was paid
becomes an order, however late. The refusal then has `details.paymentStatus`, Stripe's own status (D101): `requires_payment_method`
and `canceled` mean nothing was charged, and any other may still be paid. A success has `membershipHeldFor`, as `checkout/session` does.

**Give Stripe a `return_url` when confirming the payment** (D101), in a checkout of your own as well: Klarna, Cash App, Amazon Pay
and bank payments finish on another page and are refused without one. When the shopper is back, call `/complete`; never
trust the `redirect_status` in the address.

Money is **always recomputed server-side**; no request body has a price, total, or discount field to
supply one in. Cart tokens are 256-bit CSPRNG values — the token is the shopper's only credential,
so it protects an email and a shipping address and is never derived from the row id.

**Money components.** `discount`, `tax`, and `shipping` each carry a `state`, because a bare `0`
cannot distinguish "nothing is owed" from "we cannot calculate this" — and rendering the second as
the first is the fabrication `CLAUDE.md` forbids, at the exact moment a shopper decides to pay.
All three come from real configuration: discounts from §18.5, tax and shipping from §18.6.

**`totalState` is the field a checkout button must read.** It answers only "is this safe to charge?"
An unapplied discount code leaves it `final` — the shopper pays list price and has been told the
code did nothing; refusing there would lock a shopper out of a valid sale over a code the store
never offered. An uncalculated **shipping** or **tax** cost makes it `provisional` and checkout
returns 409, because that cost is real and charging zero means the merchant absorbs it or owes it.

**Inventory is reserved at payment authorization** into `inventory_reservations`, with the movement
appended to `inventory_ledger` as `committedDelta`. The last-unit race is solved with `SELECT … FOR
UPDATE` on the variant row *inside* the transaction, never an application-level read-then-write;
reservations are taken in ascending variant id so two carts cannot deadlock. Holds expire after 15
minutes. `products.stock` remains the source for products with no variants — reading the wrong one of the
two oversells.

**An expired hold stops counting at once** (D78, 2026-12-25, `lib/commerce/held-stock.ts`). It used to
count until the next checkout anywhere swept it, and a shopper wanting the last unit was refused before
reaching that sweep, so an abandoned checkout could leave a product sold out. The sweep, at each checkout
and hourly (§25), now only corrects `committed` in the ledger.

**A product with no variants is held too** (D78). The open checkout is the hold: its frozen lines say
what it is buying, and it is checked under a lock on the product. Nothing is written, so `products.stock`
stays the number the merchant typed until the sale completes. Storefront pages, the cart and agents see
the stock without what others hold. A USDC sale already paid on-chain is never refused for this.

**A cart has one open checkout (2026-12-18).** Opening another for the same cart — after *Change cart*, a
reload, a declined card — replaces the earlier one (`lib/commerce/replaced-checkouts.ts`): its hold is
released in the transaction that reserves again. Before, the last unit was refused to the shopper
already holding it. **Card:** the old PaymentIntent is cancelled on the merchant's account first. If it
was paid the answer is `409` "already checked out"; if it is processing, `409` "still processing"; if
Stripe does not answer, the old checkout and its hold are left alone. **x402:** the old session stays
completable, because USDC already sent cannot be called back. A cart's own hold is never a shortage in
that cart (`availableToSell(variantId, cartId)`), only in everyone else's. **A session completed after
its hold was released still takes its stock** (`consumeForSession`) — a card declined and then retried
used to sell a unit without reducing stock.

**A bank payment that takes days keeps its stock until it ends** (D169, 2026-12-28; migration 0091, applied,
`lib/commerce/pending-payments.ts`). Its fifteen minutes used to run out, so the item could be sold again before the money
came, and nobody was told that a payment was on its way or that it had failed. While Stripe says `processing`:

- the checkout has `payment_pending_at`, and its hold lasts 7 days from the last time Stripe was asked, which is every hour;
- there is no order. One would let goods be sent and the sale be counted before anybody was paid;
- after 10 minutes the shopper and the merchant are emailed once. Most such payments finish in seconds and are not mentioned;
- when it is paid, the order is made like any other. When it is not, the stock goes back, both are emailed, and the
  shopper's cart opens for 7 more days.

The hourly job (§25) does all of this. Two Stripe events only make it quicker (§17), and nothing depends on them. While a
payment is on its way the cart is not deleted (D80) and its shopper cannot be erased (`409`, `reason: "payment_on_its_way"`).

Card data will go to Stripe-hosted elements only (PCI SAQ-A). **The card rail is not implemented**:
`lib/payments/` returns an explicit `configuration_required`, and `/complete` refuses a `stripe`
session rather than accepting the caller's word that payment succeeded.

The x402 agent checkout in `app/%5Fsites/[site]/api/checkout/` is a peer path into **the same order
pipeline** (`lib/commerce/orders.ts`) and writes the same usage records. It still quotes
`price × quantity` with no tax or shipping, because that is what its 402 challenge advertised and the
agent has already settled on-chain by the time the second request arrives — refusing after
settlement would strand their money. When §18.6 lands, the fix belongs in the challenge.

### 18.5 Discounts ✅ LIVE · gift cards ⛔ DEFERRED (D33)

```ts
interface Discount {
  id: number; siteId: number;
  code: string | null;              // null = automatic, applied with nothing typed
  title: string;
  type: "percentage" | "fixed" | "free_shipping";
  percentageBps: number | null;     // 1500 = 15%. Integer, never a float (D31)
  currency: string;                 // what valueMinor and minimumSubtotalMinor are in (D122)
  valueMinor: number | null;
  appliesToScope: "order" | "products" | "collections"; appliesToIds: number[];
  minimumSubtotalMinor: number | null;
  customerEligibility: "all" | "specific"; eligibleCustomerIds: number[];
  usageLimit: number | null; usageLimitPerCustomer: number | null;
  combinesWithProduct: boolean; combinesWithOrder: boolean; combinesWithShipping: boolean;
  renewingMemberships: "none" | "first" | "every";   // default "none" (D94)
  startsAt: string | null; endsAt: string | null;
  enabled: boolean;
  status: "active" | "scheduled" | "expired" | "disabled";  // derived
  usedCount: number;                                        // derived
  exhausted: boolean;
}
```

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/discounts` | Filter by `siteId`, `q`, `automatic`, `status` |
| `GET` | `/api/discounts/:id` | Plus redemption history and `totalDiscountedMinor` |
| `POST` | `/api/discounts/validate` | **Preview** — writes nothing, consumes no usage allowance. Works during an account hold |
| `POST` | `/api/cart/:token/discount` | Storefront: apply or remove a code |

Mutations are actions (§22): `discounts.create` · `update` · `delete`.

**`status` and `usedCount` are derived, never stored** — status from `enabled` plus the date window,
usage from `discount_redemptions`. A stored counter drifts the first time a redemption is reversed,
and a usage limit enforced against a drifted counter either blocks valid customers or lets a
single-use code run forever. Same reasoning as inventory levels and customer totals.

**The merchant says what a discount does to a membership that renews** (2026-12-25, D94; **migration 0077 must
be applied first**), in `renewingMemberships`: nothing (`none`, the default), the first payment (`first`) or every
payment for as long as the member stays (`every`). Before this the cart showed money off that Stripe never gave.

- It is charged through a coupon on the merchant's Stripe account for **the exact amount the cart showed**, never a
  percentage Stripe could round differently.
- **Members keep what they joined with.** Editing, ending or deleting the discount changes nothing for them.
- **`first` may cover the whole price, for a free first period** (D114, 2026-12-26). `every` may not (`renewing_not_free`).
  One person starts free once with each discount, whatever its limits say: after that it answers `customer_limit_reached`.
  How it is bought is in §18.9.
- It counts as **one use**, when the first payment arrives, however often it renews. The redemption has
  `stripeSubscriptionId` and no `orderId`; its amount is what came off the first payment.
- The cart's `renewal: { interval, amountMinor } | null` is what each later payment is, before any tax added to it.
  Show it wherever the total is shown: the total is the first payment only.

**`appliesToScope: "collections"` covers rule-based collections too** (2026-12-25, D95), by what matches the rules when
the cart is priced. Until then only hand-picked collections worked, and a code for a rule-based one always answered
`no_matching_items`. A stock rule counts what the shopper's own open checkout holds as still in stock. Ask "is this
product in that collection?" through `membersAmong` (`lib/commerce/collection-queries.ts`), never `collection_products`.

**A discount's amounts are in its own `currency`** (2026-12-26, D122; migration 0083, applied): `valueMinor`
and `minimumSubtotalMinor`. A `fixed` discount, or any with a minimum, applies only to carts in that currency; elsewhere its
code is rejected with `wrong_currency` (which carries `currency`), and an automatic one is left out. A percentage or free
delivery with no minimum works in every currency. `discounts.create` takes `currency`, by default the store's main one
(`Site.currencies[0]`), and `discounts.update` can change it. `/api/discounts/validate` takes an optional `currency` for its
`lines` and returns the one it used. Before this the amount was a bare number, so $5.00 off was ¥500 off on a yen cart.

**A rejected code says why.** `not_found`, `disabled`, `not_started`, `expired`, `wrong_currency`, `below_minimum`
(with the minimum *and* the current subtotal), `usage_limit_reached`, `usage_limit_held`, `customer_limit_reached`,
`not_eligible`, `no_matching_items`, `does_not_combine`, `not_on_renewing`, `renewing_not_free`. "Invalid code" for all fourteen would leave a
shopper who is £2 short of a threshold with no idea they are £2 short.

**`usageLimitPerCustomer` covers guests** (D99): a person is their account or their email address, whichever they used at the
time. `usesBy` (`lib/commerce/discounts.ts`) is the only place it is counted. Opening a checkout calls off that person's older
ones on the same discount, in any cart, once there are no uses left for them (`lib/commerce/discount-holds.ts`): their payments
are cancelled at Stripe. If one was already paid, or cannot be called off, the new one answers `409`. A cart using such a discount needs an email address
or a signed-in shopper before checkout opens (`409`).

**Rejected codes are not stored on the cart** — except `below_minimum`, which is the one rejection
the shopper can fix by adding to their cart, so that code stays and starts working when they do.

**Stacking is opt-in on both sides.** A second discount joins the first only if *each* one's
`combinesWith*` flag permits the other's kind. All three flags default to `false`: defaulting to
combinable is how a store wakes up having sold everything at 70% off.

**A discount for some products comes off those products' lines** (2026-12-23), so each line refunds for
what was paid for it. `/api/discounts/validate` shows the split as `lineDiscountsMinor`, in the order
`lines` was sent. A whole-order discount is spread by price, and stacked discounts never take a line
below zero.

A `fixed` discount never exceeds what it applies to, and the total discount never exceeds the
subtotal — an order can reach zero but never goes negative. `free_shipping` zeroes the chosen
shipping rate rather than removing it, so the merchant's record still shows which service was used.

**Redemptions are recorded at order completion**, from the discounts frozen on the checkout session
— not re-evaluated, since a code that hit its limit in between would silently raise a price the
shopper already agreed to. The unique key on `(discountId, orderId)` makes a retried completion
unable to burn a code twice.

**`usageLimit` counts open checkouts** (2026-12-26, D109), because each can still be paid. While other shoppers' checkouts
hold the last uses, a code is rejected with `usage_limit_held`, which clears by itself, and an automatic discount is left
out of the price. Opening a checkout answers `409` if the last use went in between. A checkout that ran out holds nothing,
but its card payment could still be made, so it is cancelled at Stripe before its use is given to someone else
(`lib/commerce/discount-holds.ts`). A discount nobody typed never refuses a checkout.

**Frontend:** `/dashboard/discounts` (2026-08-03) — list with status and store filters, derived
redemption counts, and a **Fully redeemed** badge, since an exhausted code still reads as active by
its dates and only fails when a shopper tries it. Creation still goes through §22 actions; there is
no builder screen yet.

**Gift cards are deferred until further notice (D33, 2026-08-03)** — not "planned next". Nothing in
`/api/gift-cards` is to be built, and **no schema should anticipate them**. They count toward net
sales at **redemption**, not purchase (`docs/PRICING.md` §4.1) — but note that exclusion is
currently *asserted and unimplemented*: `lib/commerce/orders.ts` computes
`subtotalMinor − discountMinor` with no gift-card term, so adding them as a product line would
double-bill merchants and adding them as a discount would under-bill. See D33 for the three
prerequisites (split tender, stored-value ledger, metering term).

### 18.6 Tax & shipping rates ✅ LIVE (shipping, manual tax, **and Stripe Tax**)

Rate *configuration*, not logistics. **Out of scope permanently:** carrier rate shopping, label
purchase, tracking sync (`docs/PLAN.md` §3).

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/shipping/zones` | Zones with their rates. A zone with **no** rates is returned with a `warning` — it silently refuses every checkout to that destination |
| `GET` | `/api/shipping/rates` | All rates across the org, each with its zone |
| `GET` | `/api/settings/tax` | Settings + an `operational` field saying whether the chosen provider can actually calculate |
| `POST` | `/api/tax/calculate` | **Preview only** — writes nothing, never the source of a charged amount. Works during an account hold |

Mutations are actions (§22): `shipping.createZone` · `updateZone` · `deleteZone` ·
`createRate` · `updateRate` · `deleteRate` · `tax.updateSettings`. `createZone` takes up to 20 `rates`
(2026-12-30, D172), made with it or not at all.

**Zones resolve most-specific-first** — a zone naming provinces beats one naming only the country,
which beats a zone with no countries at all (the merchant's catch-all). Two matching rules whose
winner depends on row order is regional pricing that silently stops applying. **A state matches by its code or its
name** (`regionCode`, `lib/address.ts`, D88), here and in manual tax rates.

**Rate types:** `flat`, `weight_based` (grams, from variant weights, or the product's without variants), `price_based` (subtotal
bounds), and `free_over_threshold`. Bounds are **inclusive at both ends** — a merchant writing
"0–1000g £3, 1000–5000g £6" means a 1000g parcel costs £3. `free_over_threshold` treats
`minSubtotalMinor` as an ordinary eligibility bound: it is **not offered at all** below the
threshold and is always free above it, and the action layer forces `priceMinor` to 0 so no merchant
sets a number that does nothing.

**A rate's amounts are in its own `currency`, and only carts in that currency are offered it** (2026-12-26, D122; migration
0083, applied). `shipping.createRate` takes `currency`, by default the store's main one
(`Site.currencies[0]`); `updateRate` can change it. Nothing is converted. **A store that sells in several currencies needs a
rate in each**: without one, a cart in that currency has no delivery option and cannot be paid for, which readiness reports as
`NO_SHIPPING_RATE_IN_CURRENCY` (`critical`) and the setup checklist counts as not done. Before this a rate of 500 cost $5.00
or ¥500 depending on the cart.

**A selected rate is always re-quoted, never trusted from the cart.** If the cart shrinks below a
free-shipping threshold, the selection stops applying and the total goes back to `provisional`
rather than quietly staying free.

**Tax providers:** `none` (no tax line; prices stand as listed), `manual` (the merchant's own rates
by country/province, in **basis points**, to two decimals of one: 887.5 is 8.875%, D137), and `stripe` (Stripe Tax — the
decided provider, `docs/DECISIONS.md` G3, ✅ **LIVE 2026-08-17**). Manual rates resolve
most-specific-first like zones. With `pricesIncludeTax` the tax is **extracted** from the price
(`p × r / (1 + r)`), never added — adding it would charge the shopper twice. All arithmetic is
integer, half-up (D31).

**A provider that cannot calculate blocks checkout.** `manual` with no rate for the destination, or
`stripe` that cannot answer for any reason, returns `not_configured` and the sale is refused — a
merchant who selected a tax provider is telling us they collect tax, and completing without it
leaves them owing money they never charged. A store on `provider: "none"` is unaffected.

**Markii never gives tax advice** (`docs/DECISIONS.md` G2). Under Connect Standard the merchant is
the seller of record and the taxpayer; `GET /api/settings/tax` returns that disclaimer as data.

#### Stripe Tax ✅ LIVE (2026-08-17)

**Every call carries `Stripe-Account`, and that is the whole design.** The merchant is the seller of
record (G2), so their registrations decide what is owed, their account is billed for the
calculation, and the transactions backing their filings land in their Stripe Tax reports. A
calculation on Markii's platform account would answer with *Markii's* tax position — the wrong
company's number, shown to a shopper as their own. Same direction of money as the card rail, and the
exact opposite of `lib/billing/` (D4).

**Calculation and transaction are two different things and only one of them is optional.** A
*calculation* is the quote the shopper is charged from; a *transaction* is the filing record. Markii
creates the calculation while pricing the cart and the transaction **only after the payment
succeeds** — a transaction at quote time would report tax on every abandoned basket, and skipping it
entirely would leave the merchant charging tax correctly with nothing to file. It cannot be
reconstructed afterwards, because a calculation expires (90 days).

| Stage | Where it is recorded | When |
|---|---|---|
| Calculation | `carts.tax_calculation_id` (cached), frozen to `checkout_sessions.tax_calculation_id` | Pricing the cart |
| Transaction | `orders.tax_transaction_id` | After payment succeeds, post-commit |
| Reversal | `refunds.tax_reversal_id` | After a refund commits, post-commit |

**Calculations are cached on the cart, and that is a cost control.** Stripe bills the merchant per
calculation, and cart pricing runs on every render — so an uncached path would charge a merchant for
a shopper reloading a page. The fingerprint covers line amounts, tax codes, shipping, the full
destination (postal code included — US rates are decided below the state line), currency, and the
store's own settings. Cached **per cart**, never per store: a calculation converts into exactly one
transaction, so a shared id would leave the second sale missing from the merchant's report.

**Lines go to Stripe net of their own discount**, the same figure the order line records (§18.7), so
the tax base and the order cannot disagree by a penny. **An add-on taxed under a different code from its
item is its own line** (2026-12-23, `lib/commerce/tax-lines.ts`): it used to be taxed as the item was, so
a taxed mug added to an exempt loaf went untaxed. **Shipping is quoted as its own component** rather than folded into a line, because
whether delivery is taxable is a jurisdiction's decision Stripe already knows.

**`taxable: false` means no tax, whichever engine the store uses** (D60, 2026-12-23, reversing
D46). Stripe Tax is sent its non-taxable product code. A manual rate applies to the rest: the taxed goods,
plus delivery in the proportion they make up of the basket. A cart with nothing taxable in it is
`calculated` at 0 with an empty `breakdown`, and needs no rate for its destination. One manual rate still
covers everything that is taxed, so two different non-zero rates need Stripe Tax.

**It is set on the product, or on each variant once there are any** (`products.taxable`, migration 0063,
2026-12-23). `POST /api/products` and `PATCH /api/products/:id` take `taxable` (default `true`); every product
read returns it. New variants start from the product's value. **Once `stockTrackedBy` is `"variants"` the
product's own flag taxes nothing**, so `PATCH` refuses to change it with `409`, the way it refuses `stock`; use
`catalog.updateVariant`. Duplicating a product copies it. An import sets every product taxable.

**`rateBps` may have decimals** (D137): 887.5 is 8.875%. `tax.updateSettings` takes up to two, which is four of a
percent, and refuses more. Show one with `percentText`, never `toFixed(2)`.

**The cart's `tax` component carries a `breakdown`** — `{ name, rateBps, amountMinor }[]`, empty
rather than absent. Both engines produce one (a manual rate has a name and a rate; Stripe Tax returns
a row per jurisdiction) and `priceCart` was discarding it until 2026-08-17. Zero-amount rows are
dropped: Stripe returns one per jurisdiction it considered, and "0% Colorado" on a receipt is noise a
shopper has to decide is not a mistake. On a **tax-inclusive** store the breakdown is the only place
the tax figure appears, since `amountMinor` is zero there by design.

**`GET /api/settings/tax` carries three Stripe Tax facts that fail independently** (`stripeTax`, null
on other providers), and they are never merged into one tick — the same rule the domain status
surface follows:

| Fact | Whose | Failure |
|---|---|---|
| `platform` | Markii's | No `STRIPE_SECRET_KEY` |
| `connected` + `status` | The merchant's | Stripe not connected, or Stripe Tax not activated on their account (`missing[]` is Stripe's own list) |
| `activeRegistrations` | The merchant's, elsewhere | **`0` is the dangerous number** — Stripe Tax with no registration calculates a legitimate zero everywhere, so the store looks configured and collects nothing until they file. `null` means the count could not be read, not that there are none |

Read **live** on each request rather than cached at connect: a merchant activates Stripe Tax in
their own dashboard at a moment Markii is never told about, so a stored flag would be stale in the
direction that reports a working store as broken.

**Refunds reverse the tax** so the merchant does not file — and pay — tax on money they gave back.
`full` when one refund returned the whole order; otherwise `partial`, naming the filed lines the refund
took back, so what is un-filed is the tax that was returned (2026-12-23). A `flat_amount` is only the
fallback, for sales made before the lines were kept or when Stripe refuses the lines: Stripe spreads it
over the whole sale, un-filing tax on items that were not returned. **Stripe also refuses `full` once a
partial reversal exists**, so until 2026-12-23 the refund that finished an order was never reversed; those
have a null `refunds.tax_reversal_id`. Keyed on the refund id, so Stripe itself refuses a duplicate.

**Both post-payment calls are post-commit and neither can fail a transaction.** The money has
already moved; failing a settled checkout or an owed refund over a reporting call would be the worse
outcome. The residual risk runs the survivable way — a merchant's report missing an order, or
overstating a refund — and `tax_transaction_id` / `tax_reversal_id` record it as absent.

**What is absent is tried again** (2026-12-26, D121, `lib/commerce/tax-filing.ts`): `GET /api/cron/tax-filing` (§25). Until then
the call was made once, and one timeout left a sale off the merchant's report for good. `recordSaleTax` and `reverseRefundTax`
are the only two places that file anything, and read everything from the order, so checkout, a refund and the retry do the
same thing. Asking twice is safe: Stripe allows one transaction per calculation and one per reference, and its refusal names
the one it has, which is then saved (`alreadyFiled`).

**Recurring memberships (§18.9) are taxed by Stripe or not sold.** Nothing here runs on a clock, so
there is no moment months from now at which Markii could tax a renewal — the subscription is created
with `automatic_tax[enabled]` and the shopper's address is written to the Stripe customer, because
that is the only place a renewal can read a location from. **A `manual`-rate store is refused with
`409`** rather than selling a membership that is taxed once and silently never again. This changed
2026-08-17; before it, recurring memberships were untaxed on every store. **One marked not taxable is the
exception** (2026-12-23): it has no tax to lose, so it sells on any store, is created without
`automatic_tax`, and needs no address. Members who already renew keep the setting they joined with.

**`POST /api/tax/calculate` previews Stripe Tax too**, and it is a real billed call — do not fire it
on every keystroke. Its calculation id is deliberately never returned: a preview must not become the
source of a tax transaction on a merchant's filings.

### 18.7 Order operations ✅ LIVE · processor-executed refunds ✅ LIVE on card, ⛔ impossible on x402

Extends §13. Reads are REST; **every mutation is an action** (§22 rule 1), so the `POST
/api/orders/:id/…` routes this section originally sketched are invoked as
`POST /api/actions/orders.refund` and friends.

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/orders/:id` | The whole order: `customer`, `lines`, `refunds`, `disputes` (§20), `fulfillments`, `timeline`, `totals` (plus `downloads` and `licenceKeys`, §18.8) |

| Action | Risk | Notes |
|---|---|---|
| `orders.refund` | high | Partial or full, by line (+ optional shipping) or by amount on un-itemised orders. `method: "processor"` issues it on the card rail; `"manual"` records one the merchant issued. Takes back licence keys (`licenceKeyIds`), downloads and membership for the units refunded: `licenceKeyIdsTakenBack`, `licenceKeysNoLongerOwed` |
| `orders.cancel` | high | Unpaid orders, and free ones (`provider: "free"`, D96), which have nothing to refund. Returns stock not yet sent out, and takes back downloads, licence keys and membership |
| `orders.fulfill` | medium | **Manual only**: tracking number, carrier, tracking link, note, notify. `status` is `shipped` (default) or `delivered`: what is recorded counts as sent, so anything else is refused (D98) |
| `orders.updateShipment` | medium | `{ fulfillmentId, status?, trackingNumber?, carrier?, trackingUrl?, note?, notifyCustomer? }` (D98). Fields left out stay, `null` clears. `notifyCustomer` emails the details as they now stand, worded as a correction. Undoable |
| `orders.cancelShipment` | medium | `{ fulfillmentId, reason? }` (D98). Its units go back to waiting to be shipped and the row stays, marked `cancelled`. No stock, money or email. Refused once the order is cancelled. Not undoable: record the shipment again |
| `orders.addNote` | low | Append-only timeline entry, `internal` or `customer` |
| `orders.updateContact` | medium | `{ orderId, email?, shippingAddress?, sendReceipt? }` (D103). `shippingAddress` is the whole address and is accepted only while something is still to be sent; `400` with `details.missing` when a parcel could not be sent to it. Tax and delivery charges do not change; `placeChanged` says the country, state or postal code did. An email moves the order's downloads and, for a guest, its membership (`membershipsMoved`, `membershipsStayed: { tierName, why }`). `sendReceipt` emails the receipt, download links and licence keys to the address now on the order. Refused once the customer is erased. Not undoable; the audit log keeps neither address |
| `orders.resendConfirmation` | low | Reports whether a provider accepted the message |

**Orders are now itemised.** `order_lines` snapshots what was sold — title, sku, unit price,
quantity, and the line's **own** discount and tax — frozen from the
checkout session's `lineSnapshot`, not rebuilt from the catalog. Rebuilding would let a price edit
made during the reservation window produce lines that do not sum to the amount charged. Orders
placed before this return `itemised: false` and an empty `lines` array; nothing is invented for them.

**The discount and tax are what that line really had** (2026-12-23): a code for one product is on that
product's lines, and Stripe Tax's per-line answer puts no tax on an exempt line. Both used to be spread
over the order by price, so a half-price item refunded for more than was paid for it. Only what has no
line of its own is still allocated by price: a whole-order discount, and tax on delivery or at a manual
rate (over the taxed lines). Allocation is largest-remainder
(`lib/commerce/allocation.ts`) and **sums exactly** to the order's own totals. Orders placed before keep
the split they were written with. A partial refund of a line takes a cumulative slice of its allocation, so
refunding a line in pieces returns precisely its total rather than stranding a rounding remainder.

**The refund meters net sales, not the amount returned** (`docs/PRICING.md` §4.1, D36). A £59
refund containing £4 VAT and £5 postage returns £59 and writes `UsageRecord{type:"refund",
amountMinor:-5000}`. Metering the full £59 would credit the merchant for tax owed to a government
and postage owed to a carrier. The record's environment is **read from the sale**, never
re-derived — a store that went live between the two would otherwise have its reversal metered in an
environment its sale was never counted in. Idempotency is keyed `refund:{refundId}`, which is why
`usage_records` moved off its old `(orderId, type)` unique key: two partial refunds on one order are
two real events, and that key silently dropped the second.

**Two refund methods, and every surface says which one happened.**

`method: "manual"` (the default) means the merchant issued the refund themselves and is telling
Markii about it; `processorReference` holds their own Stripe refund id or the hash of their return
transfer. It is always available, on every rail.

`method: "processor"` makes Markii issue the refund on the rail:

| Rail | Behaviour |
|---|---|
| card (Stripe Connect) | ✅ Creates the refund on the **merchant's own** connected account, out of their own balance. If Markii's sales fee was taken, the same share of it is returned with the refund (`refund_application_fee`, D59) |
| x402 / USDC | ⛔ **Refused, permanently.** On-chain settlement is final and Markii holds no key that could reverse one. The refusal names the alternative: send the transfer from the receiving wallet and record it as `manual` (§20) |

Refunds carry **`moneyMovedByMarkii`**, which is now `true` for a processor refund and `false` for a
manual one — read it rather than assuming; the two are indistinguishable in a list and are not the
same event. The action result adds `processorRefundId` and `processorStatus`.

`method: "processor"` is refused — **with nothing written, so no half-recorded refund is left
behind** — when the order names no Stripe payment (placed before the card rail), when Markii is not
connected to the merchant's Stripe account, or when `processorReference` is also supplied (that
belongs to `manual`; accepting it would overwrite what the merchant typed with Stripe's own id).
Each refusal names the missing thing, because a disconnected account and an unreversible rail need
different actions from different people.

**No answer from Stripe is `502 UPSTREAM_ERROR` with `details.refund: "unconfirmed"`, never a refusal**
(D68). The money may have gone back, and nothing is recorded. Making the same refund again for the same
amount is safe for about a day, because it carries the same idempotency key; after that, look at the
payment in Stripe first.

**A `pending` Stripe refund counts as issued.** Most card refunds return `succeeded` at once, but
some settle asynchronously, and refusing those would leave money moving at Stripe with nothing
recorded here. The status is on the timeline entry and in `processorStatus`. If it later fails,
`charge.refund.updated` (§17) writes that onto the order timeline — it does **not** silently reverse
the refund record, because un-refunding means re-taking stock and reinstating revoked downloads,
which is a judgement about a real customer. **The merchant is emailed** (D84): the customer does not have the money.

**Refunds issued outside Markii are flagged, not invented.** Under Connect Standard a merchant may
refund from their own Stripe dashboard at any time. `charge.refunded` (§17) detects that the charge
is more refunded than Markii knows, writes an order-timeline note naming the gap, and emails the merchant (D84,
`lib/payments/refund-alerts.ts`), once per amount. They record it as a **manual** refund, which sends no money. It does not
create a refund row: a Stripe charge does not say which lines came back, whether to restock them, or
how much of the money was tax and shipping, and guessing there meters revenue that never existed
(D36).

**Restocking** returns units to the **location the stock left from**, recorded on the order line at
completion — not to whichever location is default today. Variant-less products still move the legacy
`products.stock` counter. A line whose product was deleted comes back in `unrestockableLineIds`
rather than being silently skipped.

**Fulfillment is manual and unverified.** Markii does no fulfillment logistics (`docs/PLAN.md` §3),
so `carrier`, `trackingNumber`, and `trackingUrl` are merchant-entered text. Responses carry
`trackingVerified: false`; no surface may present them as confirmed by a carrier.

**`fulfillmentStatus` is worked out from the lines** (`lib/commerce/fulfillment.ts`, D92) at the sale, on every shipment and on
every refund. Each line's `requiresShipping` is stored when it is sold: `false` for a download, licence key or membership,
`null` on lines from before it was recorded, which count as shipping. A line that does not ship has `quantityUnfulfilled: 0`
and `orders.fulfill` refuses it. With nothing left to send, the status is `fulfilled` if anything was sent, else `not_required`.

**The refund email says who sent the money** (D91): back to the card for a refund Stripe took, from the store for one the merchant recorded.

**Cancellation is for unpaid orders only.** A paid order is refunded — cancelling one would leave
the shopper's money with the merchant and no record of what is owed.

**Notify is never assumed.** `notifyCustomer` queues merchant mail (SES, the merchant's own domain
— `sendMerchantMail`) as a post-commit effect, so a rolled-back or dry-run action sends nothing. The
action returns `customerNotified: false` / `queued: true`, and the outcome lands on the timeline as
`email_sent` or `email_failed`. SES is not wired yet, so `email_failed` is currently the normal
result and is reported as such.

### 18.8 Digital delivery ✅ LIVE

> **Frontend:** `/dashboard/delivery` (`components/dashboard/digital-assets-panel.tsx`) and the
> product page attachment editor — verified 2026-08-17. `lib/api/delivery.ts` (`DELIVERY_API_LIVE`)
> is the typed service. The store stays private: the list has no `url`, and a paid download is a
> signed grant, never a durable address.

The **D5 beachhead**. Everything here exists because a merchant selling files never needs the
fulfillment logistics `docs/PLAN.md` §3 permanently excludes — the platform's most conspicuous gap
is irrelevant for this segment.

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/digital-assets` | The org's files, plus `usage` against the plan's G5 allowance |
| `POST` | `/api/digital-assets/uploads` | Step 1 of an upload (D62). `{ fileName, contentType, sizeBytes, siteId, label }` → `201 { uploadId, pathname, expiresAt }`. Every check happens here, before a byte is sent. Max **5 GB** a file. **`409 QUOTA_EXCEEDED`** when it would take stored files past the plan's allowance |
| `POST` | `/api/digital-assets/uploads/:id/permit` | Step 2, called by `uploadPresigned` from `@vercel/blob/client`: permission to send that one file, of that size |
| `POST` | `/api/digital-assets/uploads/:id/finish` | Step 3. Creates the file → `201`, the asset with `usage`. Safe to repeat. `409 reason: "not_uploaded"` before the file has arrived |
| `DELETE` | `/api/digital-assets/uploads/:id` | Gives an upload up and frees its allowance → `204` |
| `POST` | `/api/digital-assets` | One `multipart/form-data` request, for scripts. Max **4 MB**; larger is `400` naming the route above |
| `GET` | `/api/orders/:id` | `downloads` and `licenceKeys` for that order (§18.7) |
| `GET` | `/_sites/:site/download/:token` | **Storefront.** The page an emailed link opens: the file's name and a Download button. **Uses nothing** (D133) |
| `POST` | `/_sites/:site/api/download/:token` | **Storefront.** Redeem a grant → 303 to a signed URL. What the button posts to, and what a program calls. A refused press of the button goes back to the page (303); any other caller gets the JSON error |

| Action | Risk | Notes |
|---|---|---|
| `delivery.attachAsset` · `detachAsset` | low | Which files a product delivers. Omit `variantId` for all variants |
| `delivery.deleteAsset` | high | Removes the file from storage and from every product. **Past buyers lose access** — reports how many grants it breaks. Their download records stay (D146), and their links answer that the file is no longer available |
| `delivery.replaceFile` | high | **D146.** `{ assetId, newAssetId }` → `{ id, fileName, contentType, sizeBytes, updatedAt, activeGrants }`. The newer upload takes the old file's place under the old id, so every product and **every past buyer's link** gives the new version. The old file is deleted and `newAssetId` stops existing. Nobody is emailed and download limits stay as they were. Works on a deleted file too. `409` when the new upload is already attached or sold. Not undoable |
| `delivery.setDownloadPolicy` | low | Per-product download cap and expiry. Null means unlimited |
| `delivery.reissueDownload` | medium | Reset the counter, extend expiry, un-revoke |
| `delivery.revokeDownload` | medium | Withdraw access — fraud, chargebacks |
| `delivery.addLicenceKeys` | medium | Load keys into a product's pool. Input is **redacted** from the audit log. A `variantId` must belong to the product (2026-12-18). Orders owed a key get the new ones first, oldest order first, and are listed in `ordersGivenKeys` (D97). Counts are `licenceKeys: { available, total, takenBack, owed }` on product detail; no read returns an unsold key |
| `delivery.resellLicenceKey` | medium | **D97.** `{ licenceKeyId }`: put a key a refund took back on sale again. `409` for any other key. An order still owed one gets it |
| `delivery.markOwedKeysSent` | medium | **D97.** `{ orderId }`: the merchant sent the owed keys themselves, so Markii stops waiting to |

**Upload is a set of routes, not an action.** Actions take JSON and write their input to an audit
table, which is no place for a course file. Everything a merchant then *does* with the asset goes
through the registry (§22 rule 1).

**The file goes from the browser straight to storage** (D62), in parts, because a function accepts
4.5 MB. A row in `file_uploads` reserves the allowance from step 1, so several uploads started together
count against each other (`details.arrivingBytes` on the 409). The size recorded is what storage says
arrived. A file that arrives and is never finished is deleted by the nightly job once its permission has
run out (13 hours). **A file larger than was claimed is refused and deleted at `finish`** (`409 reason:
"size_mismatch"`), because Vercel does not hold a file sent in parts to its permitted size. Starting the same file again replaces the earlier try. No callback from Vercel is
involved, so it works on localhost.

**The grant is the entitlement; the URL is not.** A `download_grants` row carries the cap, the
expiry, and the revocation. A signed Vercel Blob link is minted per redemption and lives five minutes.
That separation is what makes a download limit enforceable at all — a URL, once handed out, cannot
be counted or withdrawn. The link in a receipt therefore points at `/download/:token`, never at
storage, or it would be dead before the email was opened.

**A deleted file that somebody bought keeps its `digital_assets` row** (D146, 2026-12-27, `lib/commerce/removed-files.ts`), with
`storage_path` `removed/{id}`: the buyers' download records hang off it. Anything that lists, attaches, delivers or adds up files
filters on `hasFile`. On `GET /api/orders/:id` such a download has `fileDeleted: true` and `redeemable: false`.

**Only a `POST` uses a download** (D133, 2026-12-27). Opening the link did, until mail scanners and link previews, which
open every link in an email, were found to use up a buyer's downloads. Each item in a `delivery.downloads` list now has
`fileRequest: { method: "POST", url }` beside `url`: an agent sends that request and follows the redirect to the file.

**Bytes never pass through a route handler** (G5). `/api/download/:token` authorises, meters, and 303s
with `cache-control: no-store`. Proxying would pay for the transfer twice and time out a function on a
large file. The file is saved under its own name: Vercel names a download after the last part of the
stored path, so that part is the merchant's file name in plain letters (`downloadName`).

**Metering is honest about what it counts.** `download_events.bytes` records bytes **authorised**,
not delivered — the transfer happens between shopper and storage and is never observable from here.
An abandoned download books a full file. The over-count falls on Markii's own cost accounting, never
on a merchant's bill.

**The G5 allowance (2026-10-07) — storage enforced, delivery reported.** The quotas are the plan
table in `docs/PRICING.md` §3, read from `lib/plans.ts`; `usage.quota` is always present and
`usage.enforcement` is `{ storage: "enforced", delivery: "reported" }` (this replaced
`advisoryOnly: true`). An upload that would not **fit** is refused before any byte is stored:

```ts
// 409
{ error: { code: "QUOTA_EXCEEDED", message, details: {
  quota: "storage", storageBytes, arrivingBytes, quotaBytes, fileBytes, overByBytes, resolution } } }
```

Stored files always keep serving — a merchant who downgrades below what they hold loses the ability
to add, never what their customers bought. **Delivery is never refused and never billed**: the meter
over-counts (above), and refusing a paid download is the wrong party paying. No media overage is
charged today. Bandwidth abuse is bounded instead by the **per-link fair-use throttle**: a grant
redeemed more than `DOWNLOAD_RATE_LIMIT` times in a UTC day (default **10**) answers `429
RATE_LIMITED` with `Retry-After`, and the throttled attempt is **not** counted against the merchant's
download limit. It keys on the grant id, never the token.

**Markii never generates licence keys.** A key it invented would not validate against the merchant's
software. Merchants load their own pool; each sale claims one with `for update skip locked`, so two
concurrent orders cannot be handed the same key. An **exhausted pool does not fail the order** — the
shopper has already paid, irreversibly on the x402 rail.

**What the pool could not cover is owed** (D97, `owed_licence_keys`, migration 0078). The order says so on its timeline, on
`GET /api/orders/:id` (`licenceKeysOwed: [{ orderLineId, productId, productName, units }]`) and in the new-order email, and the
customer's receipt says the keys will follow. The next keys loaded go to waiting orders first, oldest first, and each
customer is emailed (`licence_keys`, retried like a receipt). An hourly run gives out any free key an order still waits for.

**A refund takes back one key per unit refunded, and keeps it off sale** (D97): the customer has seen it. Which ones:
`licenceKeyIds` on `orders.refund`, else units still owed, then the last keys given out. A wrong choice is a `400` before any
money moves. Markii cannot switch a key off, so the merchant does that in their own software.

**A refund revokes the downloads it paid for**, once every copy on the line is refunded (D97): one download serves them all. Buy, download, refund,
keep the file is the whole digital-goods fraud pattern, and it is closed by default.

**Membership gating is now built — see §18.9.** Subscription-style **recurring** access still is
not: it needs Phase B recurring billing, so a membership is bought for a fixed term and does not
auto-renew.

---

## 18.9 Memberships & gating — ✅ LIVE

A **tier** is an entitlement a store sells. A product may **require** one (only members may view or
buy it) and/or **grant** one (buying it confers the tier). A product that requires the tier it grants
is a renewal, which is why those are two columns rather than one.

### What had to be built first, and was not recorded anywhere

The docs named two blockers for gating — no Phase D content model, no Phase B recurring billing.
**Neither was the real one.** Gating needs to know *who is asking*, and there was no storefront
shopper identity at all: no auth routes under `/_sites/`, nothing ever creating a `customer`-kind
user, and `customers.authUserId` declared and indexed but never read or written. Built on that,
gating would have been a dashboard toggle enforcing nothing.

So §18.3's shopper *login* landed with this section (D34):
`POST /_sites/:site/api/auth/sign-up` · `sign-in` · `sign-out`, and a server-rendered `/account`
page. **Sign-up and sign-in carry the §16 rate limits** (2026-09-13) — shopper sign-up sends
confirmation mail from the merchant's own identity (§24), so a script pointed at the form spends
the merchant's reputation. Three properties are load-bearing:

- **Sign-up stamps `user_kind: "customer"` into `app_metadata`**, which only the service role can
  write. `user_metadata` is user-writable, so a shopper could otherwise promote themselves.
- **A staff account cannot sign in at a storefront**, and the route signs the session back out
  before refusing — otherwise a staff cookie is left on the origin where merchant custom code runs.
- **Authorization resolves through the per-store `customers` row, never `auth.getUser()`** (D32
  mitigation 1). One shopper signed in across two stores is one auth user with two customer records;
  gating on the session alone would hand store A's members access to store B's catalog.

**Password reset, password change and orders** (✅ LIVE 2026-12-25, D72):

| Route (store host) | What it does |
|---|---|
| `POST /api/auth/reset-password` | `{ email }`. Mails a link from the store. `{ ok: true }` for every address, known or not. `429` past the §16 reset limits |
| `POST /api/auth/update-password` | `{ token, password }` from the link, or `{ currentPassword, password }` with a session. Ends every other session and signs this browser in. `400` for a spent or expired link, a wrong current password, or a refused new one (`details.token` is then a fresh link token); `401` with neither a token nor a session |
| `/account/reset` | asks for the link; with `?token=`, asks for the new password. Showing it never spends the token |
| `/account?page=` | the shopper's orders, 20 a page, above memberships |
| `/account/orders/{id}` | one order: items, totals, refunds, shipments with tracking, downloads and licence keys. Signed out, it goes to `/account?order={id}` and returns after sign-in |

Dates on these pages, the download page and the messages they lead to are the shopper's own day, from Vercel's
`x-vercel-ip-timezone` (`lib/storefront/shopper-dates.ts`): the pages run no script to ask the browser. UTC without it.
Email cannot know the reader's zone, so every date in one gives the time and says UTC (`mailMoment`, `lib/email/dates.ts`).

- **An order is theirs** when `orders.customerId` is their record at this store, or it was a guest
  order placed with the address they have **confirmed with Supabase**. Never the address on the
  customer record, which a merchant can edit. Anyone else's order is a 404. Only `success` and
  `cancel` orders show.
- **Downloads and licence keys need a password typed in the last 15 minutes** (D40), read from the
  session's AMR. The page asks for it with a form that posts to `sign-in` with `order`, a number only.
- **A merchant's account cannot be reset or changed here**, and gets no mail if someone tries.
- The order confirmation carries a **View order** button when the order belongs to an account. A
  guest's does not, but one with a membership says which address to sign in with (D89).

The routes accept a form-encoded body and answer `303`, so the account page needs **no client
JavaScript** — `CLAUDE.md` sanctions only three storefront islands and an account page is not one.

### The email on joining — ✅ LIVE (2026-12-26, D117, migration 0082)

Every new member of a renewing membership gets one email from the store, in their language: what they paid, the next payment and
its date, how often after that, and a link to `/account`, where they can cancel (`lib/commerce/join-confirmations.ts`). A
renewing membership makes no order, so no receipt says any of this.

- Sent when `invoice.paid` makes the membership. `customer_memberships.join_mail_due_at` stays set until it has gone, and
  `GET /api/cron/membership-reminders` (§25) tries again hourly for three days.
- The merchant is emailed once if it has not gone after four hours, or at once if the address is suppressed.
- Dropped for a member who has already stopped it. Held while the store is offline.
- Not sent for a renewal, a one-time membership (its order has a receipt), or one the merchant grants.

### The email before a first full payment — ✅ LIVE (2026-12-26, D116, D117, migration 0081)

A member who started free (D114), or paid less because of a discount on the first payment only, gets one email from the store, in
their language, 7 days before they are first charged in full: the amount, the date, and a link to `/account`. Sent by `GET /api/cron/membership-reminders` (§25,
`lib/commerce/first-charge-reminders.ts`).

- `customer_memberships.first_charge_at` is set when Stripe reports a first invoice whose **total** is 0, or a subscription sold with a
  `first` discount, and cleared by the next payment that is taken or fails. It only says when to look: the amount and the date in the email come from Stripe as it is sent.
- Nobody who cancelled, was revoked or pays the same from the start is emailed, and nobody while the store is offline. If the charge moved
  because the store was offline, the member is told the new date.
- One that fails is tried again every six hours. The merchant is emailed once if it has not gone 3 days before the charge, or at once
  if the address is suppressed.

**That charge says so on the card statement** (D118): `NAME* TRIAL OVER`, with the name the merchant's Stripe account uses on
statements, cut to ten characters. Set on Stripe's draft at `invoice.created`, beside the sales fee, so it needs that event on the
Connect endpoint. Later renewals show the usual name. If Stripe refuses it, the member is charged without the words and the event's
`detail` says so.

A Visa or Mastercard issued in Japan shows a Japanese business's Japanese name instead of that line, so for such a business the
payment says お試し終了 (kanji) and オタメシシュウリョウ (kana) after the name as well, in each script the Stripe account has a name in.
Only a payment can carry those, and Stripe makes it when the invoice is finalized, so Markii finalizes that one invoice at
`invoice.created`. Stripe still collects it an hour later. One the merchant has set not to collect by itself is left alone.

### A renewal that is not paid — ✅ LIVE (2026-12-25, D73, migration 0068)

Stripe raises `invoice.payment_failed` (or `invoice.payment_action_required`, when a bank wants the
cardholder to confirm) on the merchant's account. Until 2026-12-25 nothing happened, so neither the
member nor the merchant knew. Now (`lib/commerce/membership-failures.ts`):

- The membership carries **`renewalFailedAt`**, on `GET /api/customers/:id/memberships`,
  `memberships.grant` / `revoke` and the shopper's `GET /api/account/memberships`. The next payment that
  works clears it. **It is not a status**: access is worked out from the row (the grace period, below).
- **The member gets one email per invoice**, however often Stripe retries, from the store and in their
  language, linking to Stripe's own page for that invoice, where any card works.
- **`GET /_sites/{slug}/api/account/memberships/{id}/pay`** sends a signed-in member to that page. The
  account page links to it while a payment is owed. Refusals go back to `/account?error=`.
- **The merchant gets one from Markii**, at the billing email, saying whether the member's own mail went.
  50 a day per store.
- When Stripe ends the subscription, both are told if it was for non-payment. One cancelled in Stripe by
  hand is recorded (`renewalCanceledAt`) and mails nobody.
- **A missing retry date is never read as "gave up".** Stripe leaves it out for accounts using its
  automations.
- A store that is offline mails nobody. A first payment that fails does nothing: the shopper is on the
  checkout page.

**The three events must be on the Connect endpoint in the Stripe dashboard**; `pnpm stripe:webhooks`
reports them until they are.

### The grace period — ✅ LIVE (2026-12-25, D74, migration 0069)

How long a member keeps access after the period they paid for while the renewal is still owed. **The
merchant sets it on each tier**: `graceDays`, 0 to 30, default 3, on `GET /api/memberships/tiers`,
`memberships.createTier` and `memberships.updateTier` (undoable). A change applies to every member at once.

- `endsAt` is what was **paid for**. `accessEndsAt` is when access **stops**, and is what every gate uses
  (`accessEndsAt()` in `lib/commerce/memberships.ts`). They differ only while a membership is renewing.
- **A renewing membership with nothing owed gets at least a day**, even at 0. Stripe charges about an hour
  after a period ends, and paying members were locked out until it did.
- No grace once the renewal is stopped: by the member, the merchant, or Stripe giving up.
- **Paying during the grace continues from `endsAt`**, so the days are part of the period paid for. Paying
  after access stopped starts from that day, as before.
- **A member who cancels while a payment is owed has the subscription ended at once**, not at the end of
  Stripe's period: that period is the unpaid one, and Stripe would go on trying the card for it.

### Status is derived, never stored

There is no `status` column on `customer_memberships`. Nothing in this deployment schedules jobs, so
a stored `"active"` would keep granting access the moment `endsAt` passed, with no sweeper to correct
it — the same constraint that keeps readiness issues unstored and the §4.5 rollup unbuilt. Status is
computed from `startsAt` / `accessEndsAt` / `revokedAt` per request: `active` · `scheduled` · `expired` ·
`revoked`. **`revoked` and `expired` stay distinct** — "the merchant took it away" and "it ran out"
are different answers to a customer complaint.

Renewal **extends the existing row** rather than inserting a second, from whichever is later: now, or
the current expiry. Renewing early therefore never forfeits unused time, and renewing after a lapse
never back-dates into the gap. A lifetime membership (`endsAt: null`) is never shortened into a
finite one by a later purchase.

### Where the gate is enforced

| Point | Behaviour |
|---|---|
| `POST /_sites/:site/api/cart` | Refused, naming the tier — a refusal with no next step is unactionable |
| `POST /_sites/:site/api/checkout/session` | Re-checked **before payment starts**, since a membership can lapse between filling a cart and paying |
| `/_sites/:site/api/checkout` (x402) | **Refused** (`409`) before the challenge, for any gated product and any membership, recurring or not (D89) — an agent has no shopper session. Until 2026-12-13 it sold both, and the product page showed its "Buy via agent" block to a member viewing a gated product |
| Product page | Renders "Members only" and **omits the buy instructions**, rather than advertising a purchase that will be refused |
| Order completion | Grants conferred tiers **inside the order transaction** |
| `orders.refund` | **Revokes** them, mirroring §18.8's download revocation — closing the fraud pattern for files while leaving it open for memberships would only move the hole |

Checkout completion deliberately does **not** re-check. On the x402 rail settlement is irreversible,
so refusing there would take a shopper's money and decline the goods — the same reasoning that
leaves the §18.5 discount race documented rather than closed by a post-payment refusal.

**A guest's membership waits for their email address** (D89). It is held by the store's `customers` row for the address given
at checkout, made if there is none, and `ensureCustomerForShopper` hands that row to whoever signs in having **confirmed** the
address. Its time runs from the purchase. The order keeps `customerId: null`. Until 2026-12-25 a guest got no membership at
all, and the order's timeline asked the merchant to grant it by hand.

### Routes

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/memberships/tiers` | `commerce.read`. Member counts are computed per request, and `gatedProductCount` / `grantingProductCount` say how much a tier unlocks and how it is sold |
| `GET` | `/api/customers/:id/memberships` | `commerce.read`. Each row carries a derived `status` |

**Frontend:** `lib/api/memberships.ts` and `/dashboard/memberships` — tiers with live counts, create
and delete, and manual grant/revoke by customer search. A tier nothing sells is badged **Manual
only**, since that usually means a product is missing its `grantsTierId` rather than that it was
intended.

### Actions (§22)

| Action | Permission | Risk | Notes |
|---|---|---|---|
| `memberships.createTier` | `commerce.write` | low | `handle` is slugified and **not editable afterwards** — it may already be in storefront copy |
| `memberships.updateTier` | `commerce.write` | low | Name and description only |
| `memberships.deleteTier` | `commerce.write` | **high** | `products.requires_tier_id` is `on delete set null`, so this **ungates every product behind it** — paid-for content silently becomes public. The result reports `productsUngated` so a confirmation can say it beforehand. **Refused with `409 tier_gates_content` `{ posts, pages }`** while a members-only post or page names the tier (2026-11-26) |
| `memberships.grant` | `commerce.write` | medium | Grants or extends. Refuses a tier from a different store than the customer |
| `memberships.revoke` | `commerce.write` | medium | Access stops immediately; the record survives so history still shows they held it. A recurring one is cancelled at Stripe first (below) |

### Taking away a recurring membership ends its subscription (2026-12-19)

`memberships.revoke`, `memberships.deleteTier`, `customers.delete` and `DELETE /api/sites/:idOrSlug`
each cancel the Stripe subscriptions behind the memberships they remove, **before** removing anything
(`endRenewals`, `lib/commerce/membership-renewals.ts`). They used to change Markii's row only: the
shopper kept being charged, and after a revoke the next `invoice.paid` gave the access back. The first
three answer `renewalsEnded`; a dry run counts them and calls nothing.

**Cancelled now, not at period end**, unlike a member stopping their own renewal: the access is going,
and a payment Stripe is already retrying must not succeed and reinstate it. **Nothing already paid is
refunded.** If Stripe cannot confirm, `409` with `details.reason: "renewal_not_stopped"` and nothing is
removed; subscriptions that did end stay ended, so a retry finishes the rest. **Anything new that deletes
a `customer_memberships` row, or a parent of one, must call it too.**

### One renewing subscription per tier (2026-12-20)

`POST /_sites/:site/api/checkout/subscription` looks at what the shopper already has **on Stripe** before
opening anything (`prepareSubscription`, `lib/commerce/membership-checkout.ts`). Buying again used to open a
second subscription, charge both every period, and overwrite the only record of the first.

| What they have for this tier, on any plan | Answer |
|---|---|
| One that renews | `409`, `details.reason: "already_subscribed"`, worded for the shopper |
| One paid up and set to stop | Sold. The new period is added after the time left |
| An unpaid checkout, same price and tax | That same checkout again |
| Any other unpaid checkout, or one whose card keeps failing | Ended first, so an old tab or a retry cannot charge as well |
| Cancelled or expired | Sold |

**The `customer_memberships` row cannot answer this**: nothing tells Markii when Stripe gives up on a card or
the merchant cancels in their own dashboard, so the row can say "renews" for ever. Where the subscription sits
on a disconnected account and cannot be read, the purchase is refused only while paid access is still running.

**When the first payment is free, the route is called twice** (D114, 2026-12-26). Stripe starts a subscription with nothing to
pay at once, whether or not there is a card, so none is made until one is saved:

1. `{ cartToken }` answers `201` with `saveCard: true`, `subscriptionId: null` and a `clientSecret` (`seti_…`) for Stripe's
   `confirmSetup`. Nothing exists yet and nothing is charged. `amountMinor` is 0; `renewalAmountMinor` is what comes after.
2. `{ cartToken, setupIntentId }` checks everything again and starts it: `201`, `saveCard: false`, `clientSecret: null`,
   `status: "active"`. Safe to repeat: a lost answer gets the same membership back, never a second.

`409` on the second call: the card is not saved, or is not this shopper's; or `details.reason: "free_start_changed"`, when the
price or discount moved in between, so nobody is signed up to a price they were not shown. Access still comes from
`invoice.paid`, which Stripe sends for a bill of zero too. Cards only. The member is emailed a week before
the first charge (D116, below).

**A payment that gives the member nothing is retried or reported** (D130, 2026-12-27). On a first payment the membership is
made from the subscription, read back from Stripe. When Stripe does not answer, the webhook now fails so that Stripe sends
the event again; it used to be recorded as `ignored` and the member never got what they paid for. When the store was
offline, or the product no longer grants a tier, nobody can be given anything, so the merchant is emailed to refund the
payment and, on a first one, to cancel the subscription in Stripe. Only the merchant whose Stripe account it is.

**A new member pays the price the store shows now** (2026-12-25, D93). The first Price made for a product
used to be stored and reused for good, so after a price, currency or interval change, or for a second
option, new members were charged the old terms every period. `recurringPrice`
(`lib/commerce/membership-billing.ts`) now looks the Price up on Stripe by what it charges (product,
interval, currency, amount, tax included or added, tax code) and makes one when there is none.
`products.stripe_recurring_price_id` is no longer read. **Members who already renew keep the price they
joined at.** The route also refuses, `409`, a cart with a blocking `issue` (no option chosen, sold out) and
two options of one membership.

Subscribing again clears `renewalCanceledAt`, which belonged to the old subscription. Left set, the
member was told the new one did not renew and could not stop it.

### Refunds

**A refund takes back the unused time the refunded lines added, and nothing else** (2026-12-22). It used
to end the whole membership, so refunding a one-month extension also took the year bought before it.
Now the membership ends only when nothing is left; otherwise it gets shorter. The `refunded` timeline
entry reports both, as `membershipsRevoked` and `membershipsShortened: [{ tierName, endsAt }]`.

- **Every unit counts.** Two of a one-month membership grant two months, and refunding one takes one
  back. Before this, two were charged for and one was granted.
- **Only the latest purchase is taken back.** Refunding an older order whose membership a newer purchase
  has extended leaves the membership alone. Fully refunding the latest makes the one before it refundable.
- **A membership Stripe is renewing is shortened, never revoked**, or the shopper would go on being
  charged for access they no longer have.
- What each line added is recorded on the order's `placed` timeline entry (`data.tiers`,
  `lib/commerce/membership-grants.ts`); there is no new column. **An order from before this has no record,
  so refunding it still ends the membership whole**, unless Stripe is renewing it.

### Members-only posts and pages — ✅ LIVE (2026-11-26) · migration 0054, applied

Gating reached content once there was content to gate (Phase D's pages, the blog). **Owner decisions:**
posts and builder pages both; a visitor without the tier gets a **teaser and a way to join**, never a 404.

- **Set it:** a post's `requiresTierId` on `blog.createPost` / `blog.updatePost` (a tier of the post's
  store, or `null`); a page's with **`builder.setPageAccess`** (§19) — a draft change that goes live with
  the next publish. Not the home page, templates or regions.
- **What a non-member sees:** the title, cover and **the merchant's own excerpt** (a post) or SEO
  description (a page), and a notice — *"Members only. This post is for Tea Club members. Sign in if you are
  one. Join with …"* — linking to the enabled products that **grant** the tier (`contentGateFor`, at most
  five, renewals excluded because a non-member cannot buy one). `MembersGate` in `@markii/renderer`, so an
  export draws the same notice.
- **The rule: a gated body reaches a member and nobody else.** The body is never rendered into a
  non-member's HTML. **`excerptOf` returns only the merchant's excerpt on a gated post** — never the body's
  opening words — and every listing goes through it, so `/blog`, the feed, the read API, link previews and
  `llms.txt` cannot leak by default. Gated posts and pages stay **listed** (index, feed with
  `<category>Members only</category>`, sitemap, `llms.txt` with "Members only.") and are **left out of
  `llms-full.txt`**, whose point is the full text. JSON-LD carries `isAccessibleForFree: false` (plus
  `hasPart` on a post a member is reading), so the difference between what a member and a crawler see is
  declared, not cloaking.
- **The builder preview shows everything**, with a note of what shoppers see instead — the merchant is
  reading their own draft.
- **Fails closed.** The three tier columns have **no `on delete`** clause, unlike
  `products.requires_tier_id`. `memberships.deleteTier` answers `409 tier_gates_content` with `{ posts,
  pages }` while any post or (draft or live) page names the tier, and `builder.restoreVersion` answers
  `409 tier_missing` for a version whose members-only pages name a tier deleted since. A store export
  remaps snapshot tiers and turns an unmappable one into `-1`, never `null`.

Products still work as before: their details are public and only buying is gated, so a deleted tier
still ungates them (`productsUngated`).

(Recurring billing was listed under "Not built" here until 2026-09-14, a month after it shipped.)

---

## 19. Site builder & content — ✅ LIVE (M1 foundation 2026-10-31 · M2 editor + live preview 2026-11-01 · M3 brand agent 2026-11-02 · M4 templates, regions, bindings 2026-11-03 · M5 agent documents 2026-11-12 · M6 custom CSS/HTML 2026-11-13 · M7 editor polish 2026-11-14) — Phase D, D51

Architecture in **`docs/BUILDER.md`**. Pages are versioned JSON node trees, never HTML strings.
**Reads are REST; every write is a registry action** (`POST /api/actions/builder.*`), so the
editor, the brand agent and MCP clients share one mutation path. Typed client: `lib/api/builder.ts`
(`BUILDER_API_LIVE = true`).

**Draft vs published.** Edits change the draft; the storefront reads only what `builder.publish`
copied live. A site with no design, or no published home, renders the fixed storefront exactly as
before (`docs/BUILDER.md` §14). Publishing is **site-wide and atomic** — every page, the theme and
its tokens — and writes a version snapshot.

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/builder/blocks` | Block registry as data: each block's props JSON Schema, defaults, `editorPanel` (generate the inspector from it), semantics, `bindable`, `requiresScope`; presets; token scales (fonts, radius, maxWidth); `data` — the binding paths, conditions and repeater sources (M4) |
| `GET` | `/api/builder/sites/:idOrSlug` | The design: `{ started: false }`, or draft `themeId`, `tokens`, `contrast` warnings, `revision`, `publishedRevision`, `hasUnpublishedChanges`, `publishedVersion`, `publishedAt`, `agentLock`, `pages[]` (`id, handle, title, deleted, published, path`), `templates[]` and `regions[]` (M4) |
| `GET` | `/api/builder/sites/:idOrSlug/pages/:pageId` | One document — page, template or region (`kind`): draft `tree`, `seo`, and `published` (the live copy) or null |
| `GET` | `/api/builder/sites/:idOrSlug/revision` | `{ started, revision, publishedRevision, agentLock }` — one indexed read; poll it to reload the preview |
| `GET` | `/api/builder/sites/:idOrSlug/checks` | Pre-publish checks on the draft: `{ results[], blocking }` |
| `GET` | `/api/builder/sites/:idOrSlug/versions` | Published versions, newest first |
| `GET` | `/api/builder/sites/:idOrSlug/diff` | 2026-11-21. What changed between two design states: `?from=&to=`, each `draft`, `live` or a version number; default **live → draft**, i.e. "what publishing would change". `{ from, to, identical, theme, tokens[], customCss, headCode, documents[], summary }` — `from`/`to` are `{ ref: "draft"\|"version", version, live, note, publishedBy, publishedAt }`; each document is `{ id, kind, handle, title, change: "added"\|"removed"\|"changed", fields[], nodes: { added[], removed[], changed[] } }`, a node `{ id, type, label }` and a changed one adds `changes[]` of `{ field, before, after }` (`props.text`, `styles.md`, `moved`, `bindings`, `visibleWhen`, `customClass`, `intent`). Unchanged documents and nodes are left out; values over 160 characters are cut with `…`; theme CSS is lengths only and scripts are `headCode.changed` only. A reorder reports the fewest moves that explain it — blocks pushed down by an insertion are not "moved". `409` `design_not_started` / `nothing_published` (asked for `live` before the first publish); `404` an unknown version; `400` a malformed side |
| `GET` | `/api/builder/sites/:idOrSlug/saved-blocks` | The site's saved blocks by name (M7); each `node` is ready for `builder.insertNodes` |
| `POST` | `/api/builder/sites/:idOrSlug/preview-session` | `201 { url, expiresAt }` — a two-hour live-preview URL for the editor's iframe (M2). A route, not an action: the result is a credential and must stay out of the audit log, as API tokens do |
| `POST` | `/api/builder/sites/:idOrSlug/theme-export` | D53. `201 { url, expiresAt, source, documents, savedBlocks, images, headCodeLeftOut }` — the design as a theme package file with the store's own images inside, behind a five-minute link. Body `{ source: "draft" \| "published" }` (default draft). `cms.read`. A route: the result is a download link |
| `POST` | `/api/builder/sites/:idOrSlug/theme-import/upload-url` | D53. `201 { uploadId, uploadUrl, method: "PUT", headers }` — the browser `PUT`s the file straight to private storage (past 4.5 MB a request cannot carry it). A new `uploadId` every time. `cms.write` |
| `POST` | `/api/builder/sites/:idOrSlug/next-export` | D53, 2026-11-20. `201 { url, expiresAt, files, bytes, storeUrl, storeLive }` — the storefront as a **Next.js app** the merchant owns, a zip behind a five-minute link. It reads the store **live** through the storefront read API (§23) and draws with `@markii/renderer`, so design and catalogue changes need no re-export; **in every language the store offers**, at the same `/{code}/` addresses (2026-12-08, §30); it checks out on this store's hosted cart (`/cart?recover=`). Apache 2.0 throughout, **no secret inside**. `storeLive: false` for a draft or paused store — it exports, and shows nothing until live. `cms.read`. A route: it changes nothing |
| `POST` | `/api/builder/sites/:idOrSlug/theme-import` | D53. `{ uploadId, discardUnpublished? }`, `?dryRun=1` — checks and stores the file's images in this org, then runs **`builder.importTheme`**. Answers the invocation outcome plus `images` |

All `cms.read`. Writes are `cms.write`:

| Action | Risk | Agent may run (D51) | What |
|---|---|---|---|
| `builder.startDesign` | low | — | Create the design: draft theme + a home page that reproduces today's storefront. Idempotent |
| `builder.addBlock` · `insertNodes` · `insertPreset` | low | ✅ | Add one block / whole subtrees / a preset (hero, imageWithText, featureRow, faqSection, productShowcase) |
| `builder.removeNodes` · `moveNode` · `duplicateNode` | low | ✅ | Structure edits |
| `builder.moveNodes` | low | ✅ | M7: several moves as one step and one undo |
| `builder.saveBlock` · `deleteSavedBlock` | low | — | M7: the site's saved-block library (not the draft) |
| `builder.setProps` · `setStyles` | low | ✅ | Block content (validated by the block's schema) / style **tokens** per breakpoint (`base`, `sm` 640, `md` 768, `lg` 1024; `null` clears) |
| `builder.setTheme` · `setThemeTokens` | low | ✅ | Base theme / token overrides (hex colours, curated fonts, radius and width scales; `null` resets). Result carries WCAG contrast warnings |
| `builder.createPage` · `updatePage` | low | ✅ | Pages at `/pages/{handle}`; title, handle, SEO. Home's handle is fixed, and so are templates' and regions' |
| `builder.setPageAccess` | medium | — | 2026-11-26 (§18.9): `{ siteId, pageId, requiresTierId }` — make a page members-only for a tier of this store, or public (`null`). Draft; live at publish; in the diff as `requiresTierId`; undoable. `409` for home, a template or a region. Its own action so the brand agent can never run it |
| `builder.customizeTemplate` · `customizeRegion` | low | ✅ | M4: start the product/collection template or the announcement/header/footer region from the built-in layout. `{ pageId, created }`; idempotent |
| `builder.setBinding` · `setVisibility` | low | ✅ | M4: bind props to data paths (`null` unbinds) / show a block only when a condition holds (`null`: always) |
| `builder.setCustomClass` | low | ✅ | M6: a block's custom classes (`null` clears) |
| `builder.setCustomCss` | **high** | — | M6: the site's theme CSS, checked on save. A person only |
| `builder.setHeadCode` | **high**, step-up | — | M6: the storefront's custom scripts. `cms.scripts`, a person only |
| `builder.deletePage` · `restorePage` | medium | — | Soft delete in the draft; a deleted page keeps serving until publish. On a template or region it is **reset**: the built-in layout returns at publish |
| `builder.publish` | **high** | — | Atomic publish; tokens and agents get `HUMAN_APPROVAL_REQUIRED` |
| `builder.discardDraft` · `restoreVersion` | medium | — | Draft back to live / a version copied into the draft. Not undoable |
| `builder.stopAgent` | low | — | Stop the brand agent: frees its edit lease so the editor is writable at once. `{ stopped, sessionId }`; `stopped: false` when no agent was editing. The one write that gets through the lease. Not undoable |
| `builder.copyDesign` | **high** | — | D53: another store's design (same org, both in the caller's stores) into this draft — theme, tokens, theme CSS, every page, template and region, saved blocks. `source: "published"` (default) or `"draft"`. Images stay as they are. Not undoable |
| `builder.importTheme` | **high** | — | D53: a theme package (`format: "markii.theme"`, `version: 1`) into this draft. Every image must already be an https URL — files with bundled images go through `…/theme-import`. Not undoable |

Every draft write answers with the new `revision` (null when nothing changed). All are undoable
through `POST /api/actions/:id/undo` except publish, discard, restore, copy and import.

**Refusals to handle by code:**
- `409 AGENT_EDITING` — the brand agent holds the site's edit lease (owner, 2026-10-31: one writer
  at a time; the agent holds the pen while a turn runs). Applies to every non-agent writer — the
  dashboard, the HTTP API, MCP tokens — and to an agent whose turn was stopped. Expires on its own.
- `409 CONFLICT`, `details.reason: "design_not_started"` — call `builder.startDesign`.
- `409 CONFLICT`, `details.reason: "checks_failed"`, `details.checks` — publish blocked by errors.
- `400 VALIDATION_ERROR` — an edit the registry refuses (nesting, schema, limits: 500 blocks, depth
  12); `404` — a stale node id.

**Live preview (M2).** The URL is the real storefront renderer showing the **draft**: `https://preview.{ROOT_DOMAIN}/t/{token}/{slug}/…` — its own origin, so dashboard cookies never reach it — or `{app}/preview/t/{token}/{slug}/…` where storefront subdomains do not load (`localhost`, `*.vercel.app`), a path form refused when they do. The token is in the path, not a cookie, so links stay inside the preview without third-party cookies. Every storefront API under it answers `403` (no cart, checkout or sign-in against a draft); responses are `no-referrer`, `noindex`, `no-store`; nothing is logged as traffic; an expired, foreign or unknown token is `404`. The page carries a preview-only script (`components/storefront/preview-bridge-script.ts`) that exchanges `postMessage`s with the dashboard origin only. It reports the path, clicks, drags, typed-over text and shortcuts; the editor sends the selection and which containers a drag may land in, and turns every report into an ordinary `builder.*` action (D175). A drop names a container and a neighbour, never a position. Slugs `preview`, `app` and `www` are reserved for sites.

**Storefront.** `/` renders the published home design when there is one; `/pages/{handle}` serves
published pages; the published theme tokens reach every storefront page through `ThemeRoot`.
Published HTML carries no editor attributes and no builder JavaScript; FAQ blocks publish
`FAQPage` JSON-LD. **The editor is `/dashboard/websites/{slug}/design`** (M2), and the **brand agent** is
its Agent tab (M3, §27). **M7 is built too** — see the end of this section.
**Custom code (M6, 2026-11-13) — levels 1–3 of `docs/BUILDER.md` §8; custom scripts followed the same day (below).**
**Migration 0047** adds `site_designs.draft_custom_css` / `published_custom_css` — apply it before
deploying this code, or every storefront page fails reading the design row.

- **Custom classes** — `node.customClass`, up to 5 tokens, `mk-`/`sf-` refused. `builder.setCustomClass`
  (low, the brand agent may run it).
- **Theme CSS** — `builder.setCustomCss` (**high**: agents and API tokens get
  `403 HUMAN_APPROVAL_REQUIRED`). Checked, not rewritten: `400 VALIDATION_ERROR` with
  `details.problems` for `<`, `@import`, non-https `url()`, `expression()`/`javascript:`/
  `behavior`/`-moz-binding`, unbalanced braces, or more than 20,000 characters. Published, discarded,
  versioned and restored with the rest of the design; `customCss` on the design summary.
- **Custom HTML block** (`html`, category `advanced`) — rebuilt from an allowlist on save **and**
  on render (`packages/renderer/src/sanitize.ts`): no script, style, iframe, form, svg, object or event
  handler; links http(s)/mailto/tel/relative only; images https only; `data-mk-*` and `mk-`/`sf-`
  classes stripped. **Only a signed-in person may write it**: any tree edit that adds or changes
  custom HTML — `addBlock`, `insertNodes`, `setProps`, `duplicateNode` — from an agent or API token
  is `403 HUMAN_APPROVAL_REQUIRED` with `details.reason: "custom_code"`. Removing one is anyone's.
- **Never on the cart or account pages** — neither the theme CSS nor any custom HTML, including in
  the header and footer regions (CSS alone can read what a shopper types). **Never in agent
  documents** — custom HTML is absent from `llms-full.txt`; the sitemap, `llms.txt` and `agent.md`
  never carried page content.
- Checks: `EMPTY_CUSTOM_HTML` and `CSS_BUDGET` (§13's ~50 KB across block, document and custom CSS),
  both warnings.

**Custom scripts, the storefront CSP and the cross-origin guard (M6, 2026-11-13 — owner decision:
head snippets only, no script in a custom HTML block, the CSP as its own step).** **Migration 0048**
adds `site_designs.draft_head_html` / `published_head_html` — apply it before deploying this code.

- **`builder.setHeadCode`** — `{ siteId, html }` → `{ headHtml, removed, revision }`. Permission
  **`cms.scripts`** (new; owner, administrator, developer), **`high`** (agents and API tokens get
  `403 HUMAN_APPROVAL_REQUIRED`) and **step-up** (`403 MFA_REQUIRED` without a second factor in the
  last 15 minutes). The snippet is rebuilt (`lib/builder/head-code.ts`) into `<script>` (https `src`
  or inline), `<meta name|property>`, `<link rel=preconnect|dns-prefetch>` and `<noscript>` https
  images; anything else is dropped and named in `removed` — `<meta http-equiv>`, iframes, stylesheets,
  a pasted `nonce`, event handlers. `400 VALIDATION_ERROR` with `details.problems` when nothing usable
  is left or it is over 20,000 characters. Undo is the same action (step-up again).
- **Draft → publish like the rest of the design.** `headHtml` and `headHtmlChanged` on the design
  summary; `HEAD_CODE_CHANGED` (warning) in the checks while the draft differs from what is live;
  published, discarded, versioned and restored with everything else. **Restoring a version whose
  scripts differ from the draft's** needs a person holding `cms.scripts` (`403`, `details.reason:
  "custom_code"`), so a token cannot bring back a removed tag that way.
- **Where it runs**: every storefront page through `StoreTop`, with this request's CSP nonce on each
  script — **never on the cart or account, never in the builder preview**, never as a draft. React
  hoists `<meta>`, `<link>` and `async` scripts into `<head>`; inline scripts run at the top of the
  body.
- **Storefront CSP** (`lib/storefront/csp.ts`, set in `proxy.ts`): a fresh nonce per request;
  `script-src 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'` (the preview: the dashboard origin). Cart and account limit
  `connect-src`/`frame-src` to the store and Stripe; other pages allow `https:` there so analytics can
  report. Not on storefront `/api/*`. `STOREFRONT_CSP=report-only|off` exists for an incident.
- **Cross-origin writes are refused on every host** (`lib/http/cross-origin.ts`, first thing in
  `proxy.ts`): a non-GET that carries cookies and that the browser marks as from another origin
  (`Sec-Fetch-Site: same-site|cross-site`, or a foreign `Origin`) gets `403 CROSS_ORIGIN_REFUSED`.
  Sibling subdomains are one *site*, so `SameSite=Lax` let a script on `{slug}.markii.shop` post to
  the dashboard with a visiting merchant's cookies — harmless while storefronts ran no merchant
  script, not once they do. Servers, webhooks and API tokens send neither header, or no cookie, and
  pass.
**Editor polish (M7, 2026-11-14 — owner decision: built now, though FRONTEND.md had deferred it the
same day).** **Migration 0049** adds `site_saved_blocks` (RLS on) — apply it before deploying.

- **`builder.moveNodes`** — `{ siteId, pageId, moves: [{ nodeId, parentId, index? }] }`, applied in
  order, each seeing the page the previous move left. One action, one undo (the inverse replays the
  moves reversed, each back to its `from`). `low`, and the brand agent may run it like `moveNode`.
- **Saved blocks** — `builder.saveBlock` `{ siteId, name, node }` → `{ savedBlockId, name, nodeCount }`
  and `builder.deleteSavedBlock` `{ siteId, savedBlockId }`; `GET
  /api/builder/sites/:idOrSlug/saved-blocks` → `{ items: [{ id, name, type, nodeCount, node,
  createdBy, createdAt }] }` (`cms.read`). Per site, names unique (`409`, `details.reason:
  "name_taken"`), 100 per site (`"limit"`). The node is stored **without ids**, built and cleaned like
  any insert (custom HTML rebuilt from the allowlist); inserting it is `builder.insertNodes` with that
  `node`, which checks it again — so a token still cannot place custom HTML that way. Not draft edits:
  no lease, no revision, and **not the agent's** (no `agentExecution`). Deleting one leaves pages that
  used it alone — an insert copies. Both undoable.
- **Copy, paste and duplicate are `builder.insertNodes`** with id-less subtrees (paste across pages and
  stores; the clipboard is per browser, never stored server-side). No new action.

**Theme packages — copy, export, import (D53, 2026-11-19).** A store's design as one portable
document (`packages/renderer/src/theme-package.ts`): `format: "markii.theme"`, `version: 1`, `theme { themeId,
tokens, customCss }`, `documents[] { kind, handle, title, seo, tree }`, `savedBlocks[] { name, node }`.
The same format carries store-to-store copy, file export/import, and later the marketplace and the
design half of a store export.

- **What never travels:** head code (custom scripts) — the importing store keeps its own, and copying a
  script across is `builder.setHeadCode` with its step-up (`copyDesign` answers `sourceHasHeadCode`,
  the export answers `headCodeLeftOut`); and row ids — blocks name store data by slug and handle.
- **Both writes are `high`** (theme CSS and custom HTML are a person's to write) and **replace the
  draft, never what is live**. Neither is undoable, so both refuse with `409`, `details.reason:
  "unpublished_changes"` when the draft holds unpublished work, unless `discardUnpublished: true`.
  A store never designed gets a design started. Documents the package lacks leave the draft (a live
  one keeps serving until publish); saved blocks join the library, and a name the store already uses
  keeps the store's own (`skipped: [{ name, reason: "name_taken" | "limit" }]`).
- **Images.** An image can sit in exactly four places — a block prop whose editor field is an image
  (`image.src`, `storeBrand.logoSrc`, and any added later), a page's `seo.ogImage`, `<img src>` in
  custom HTML, and `url()` in theme CSS — and one walker covers all four. A **copy** inside one org
  keeps every URL: both stores share the org's uploads. An **export** copies the store's own uploads
  (`{orgId}/…` in the public store) into the file as `asset:{sha256}` with the bytes in `assets[]`; images
  hosted anywhere else, another org's uploads included, stay as links and are listed in
  `images.external`. An **import** checks each image's hash, size and file signature, stores it at
  `{orgId}/theme-assets/{sha256}.{ext}` in the importing org (content-addressed: the same theme twice
  stores each image once), and rewrites the references. Limits: 100 images, 5 MB each, 25 MB in all
  (`409 reason: "package_too_large"`). **Not counted against the storage quota** — G5 meters the files
  merchants sell, and public images are uncounted by design.
- **Files go through storage, never through a function body** (Vercel caps both directions at
  4.5 MB): export writes one file per store to the private store and answers a five-minute link;
  import is upload-url → browser `PUT` → import by `uploadId`. **Each upload has its own path**:
  verified 2026-11-19, a server read of an object URL returned a file after it had been deleted, so a
  reused slot could import the file a person had just replaced. A refused import can leave stored
  images behind, at content-addressed paths a retry reuses.

**Store export — ✅ LIVE (2026-11-21, D53).** One store **whole**, for a self-hosted Markii to import:
catalogue (categories, products, options, variants, inventory ledger, locations, collections),
customers with addresses and memberships, orders with lines, refunds, fulfillments, events and
download grants, discounts and redemptions, shipping, tax settings, sold files with their licence
keys, and the design — draft, published and version history as rows, **not** a theme package, because
a store moving house takes its unpublished work and its history with it.

- **`store.export` `{ siteId }`** — a registry action through `POST /api/actions/store.export`.
  → `{ url, expiresAt, bytes, counts: { [table]: n }, files: { digitalAssets, publicMedia,
  linksExpireAt }, headCodeLeftOut }`. `url` is a five-minute link to `{slug}-store.zip`
  (`store.json` + `README.md`), stored at one path per store in the private file store. **A read made an
  action on purpose**: it hands over every customer's personal data, so it takes a new **`store.export`**
  permission (owner and administrator only), is `high` (no token or agent may run it) and asks for
  **step-up**; the audit row stores the result with `url` redacted. `?dryRun=1` returns `counts`
  without making a file or a link. Store-scoped members may export their own stores.
- **Sold files travel as signed links** valid 24 hours (`files.linksExpireAt`), never as bytes in the
  zip — a 2 GB course would not fit in a function. Product and design images are public links and are
  listed in `files.publicMedia` (found by scanning every string in every row, so a new image field is
  carried without being listed). A file that cannot be signed refuses the export (`502`).
- **What stays behind** is declared, not forgotten (`lib/store-export/spec.ts`): staff, tokens,
  storefront keys, integrations, the audit log, analytics, carts and Markii's billing records as whole
  tables; and as columns, the shopper's login (`customers.authUserId` — they sign up again with the
  same email and are linked to their record), the payout address and payment rails, the custom domain
  and its proof, the store's live status (it arrives as a draft), audit pointers, and **custom scripts,
  including those in past versions' snapshots** — scrubbed at export, so the file never holds them.
  A unit test fails when a table is added to the schema without being classified.
- **Import is a shell command on the receiving deployment**: `pnpm store:import <zip> --org <orgId>
  [--slug] [--keep-image-links]`. It refuses before writing anything — unknown org, taken address, a
  schema older than the export's, expired file links, a download link or Stripe subscription that
  already exists there (the source store is in the same database) — then copies sold files and
  images into its own storage and writes every row in **one transaction**. Ids are allocated up front
  and every foreign key is remapped from Drizzle's metadata; ids inside JSON (suggested products,
  add-ons, including those on past order lines, discount targets and eligible customers, version snapshots' document ids) are remapped by
  hooks beside the table. It writes directly, like `db:seed`, because it restores history no action
  creates. Stripe ids are kept — they are on the merchant's own account — so recurring memberships
  keep renewing wherever that account's Connect webhook points.

**Storefront redirects — ✅ LIVE (2026-11-21, `docs/BUILDER.md` §15 step 12).** **Migration 0051**
adds `site_redirects` (RLS on) — apply it before deploying. An old link — usually from the platform the
merchant moved from — sent on to where that thing lives now. Typed client: `lib/api/redirects.ts`.

- **Fires only where the storefront would answer 404**: a path no route claims (the catch-all
  `app/%5Fsites/[site]/[...path]`, e.g. Shopify's `/products/…`), or a product, category, collection or
  page that is gone (`/p/…`, `/c/…`, `/collections/…`, `/pages/…`). So a redirect **never hides
  something that exists**, and costs one indexed read on a miss only. Never in the builder preview;
  never from a paused or billing-halted store.
- **Live when saved** — not part of the draft design or publish, because it changes nothing a shopper
  could already reach. 308 when `permanent` (default), 307 otherwise. The target is used as stored; the
  request's query string is not carried over.
- **Old links are matched normalised**: a full URL from the old store is accepted and its host dropped;
  query and fragment dropped, decoded, slashes collapsed, no trailing slash, **lower case**. Refused as a
  source (`400`, `details.field: "from"`), because a rule there could never fire: `/`, `/collections`,
  and anything under `/api`, `/_next`, `/cart`, `/account`, `/download`, `/search`, `/llms.txt`,
  `/llms-full.txt`, `/agent.md`, `/sitemap.xml`, `/robots.txt`.
- **Targets** are a path on this store (`/p/green-tea`, query allowed) or an absolute `https://` URL.
  Refused (`details.field: "to"`): `http:`, any other scheme, protocol-relative `//host`, credentials.
- `GET /api/sites/:idOrSlug/redirects` — `{ siteId, total, items: [{ id, from, to, permanent,
  createdBy, createdAt }] }` by old link; `?q=` matches either side, `?limit=` (200, max 1000),
  `?offset=`. `cms.read`.

| Action | Risk | What |
|---|---|---|
| `redirects.create` | low | `{ siteId, from, to, permanent? }` → `{ redirectId, from, to, permanent }`. `409` `from_taken`, `loop` (it would close a cycle with existing rules), `limit` (10,000 per store). Undoable |
| `redirects.update` | low | `{ siteId, redirectId, to?, permanent? }` — the old link stays. `409` `loop`. Undoable |
| `redirects.delete` | low | `{ siteId, redirectId }`. Undoable — undo recreates the rule under a new id |
| `redirects.import` | medium | `{ siteId, redirects: [{ from, to, permanent? }] (≤ 1,000), replace? }` → `{ created, replaced, skipped: [{ row, from, reason }], total }`. Each row checked on its own; bad rows (invalid, duplicate in the list, existing without `replace`, loop) are reported and skipped, the rest land together. **Dry-run first** to show the report. Not undoable |

All `cms.write`, per store (D52 scoping), on no agent's allowlist. The table travels in the store
export (D53).

**Renames leave a redirect behind (2026-11-22).** A product slug change (`catalog.updateProduct`), a
collection handle change (`catalog.updateCollection`) and a builder page's handle going live
(`builder.publish` — a draft rename moves nothing until then) each write a permanent redirect from the
old address to the new, in the same transaction (`lib/storefront/redirect-moves.ts`). The first two take
**`redirectOldLink: false`** to opt out; a move to another store is never followed. Rules the merchant
wrote win: an existing redirect *from* the old address is kept; redirects *pointing at* it are re-pointed
to the new address (one hop, not a chain); a redirect from the new address back to the old is removed,
since the new address answers now. That is how an **undo** of a rename comes out: the old address
works again, and the renamed one redirects back to it. Each redirect written shows in the action's
audit diff under path `redirect`. **A category's slug is followed too since 2026-12-27** (`catalog.updateCategory`, D145), from
`/c/{old}`.

**Blog — ✅ LIVE (2026-11-22, `docs/BUILDER.md` §15 step 12).** **Migration 0052** adds `blog_posts`
(RLS on) — applied to the shared database 2026-11-22. Typed client: `lib/api/blog.ts`.

- **Not part of the design.** A post publishes on its own (`blog.publishPost`) and edits to a live post
  are live when saved, as on Shopify's blog. Its own table, so a design publish never pushes a post and a
  design restore never takes one down.
- **Status is derived per request** from `publishedAt`: null `draft`, future `scheduled`, past
  `published`. A scheduled post goes live because the clock passed — nothing runs.
- **Body is Markdown, parsed to a tree** (`@markii/renderer/article`, Apache): paragraphs, `#`/`##` → h2,
  `###`+ → h3 (the title is the only h1), lists, `**bold**`, `*italic*`, inline code, `[links](/path)`
  (safe hrefs only), `![alt](https://…)` alone on a line (https only), `> ` quotes, fenced code, `---`.
  Raw HTML renders as text; no `dangerouslySetInnerHTML`. 50,000 characters.
- **Storefront:** `/blog` (live posts, newest first, 20 a page, `?page=`; `Blog` JSON-LD; RSS
  `<link rel=alternate>`), `/blog/{handle}` (`BlogPosting` JSON-LD, Open Graph `article`; the cover or the
  body's first image loads eagerly), `/blog/feed.xml` (RSS 2.0, latest 20). A post shoppers cannot see
  answers through the store's redirects, then 404. **The builder preview shows drafts and scheduled posts**,
  labelled, with no JSON-LD; the feed never does. Paused stores answer 404.
- **Agents and crawlers:** the sitemap lists `/blog` and every live post; `llms.txt` gains a `## Blog`
  section (latest 20) and the feed's address; `llms-full.txt` carries the latest 50 posts in full,
  re-serialised from the tree. `noindex` posts are left out of all three.
- `GET /api/sites/:idOrSlug/blog/posts` — `{ siteId, total, items: [{ id, handle, title, excerpt,
  coverImage, coverAlt, author, status, publishedAt, path, createdAt, updatedAt }] }`, drafts first then
  newest; `?q=`, `?status=draft|scheduled|published`, `?limit=` (50, max 200), `?offset=`.
  `GET …/blog/posts/:postId` adds `body`, `seo`, `autoExcerpt` and `description` — and there
  **`excerpt` is what the merchant typed** (`""` when none), while `autoExcerpt` is what shoppers see
  (theirs, or the body's opening words). An editor fills its field from `excerpt`. `cms.read`.
- **Builder block `blogPosts` ("Latest posts", 2026-11-25):** `{ limit: 1–12 (3), layout: "grid" | "list",
  showExcerpts, showImages }` — the store's newest **live** posts as cards linking to each post, drawn
  with the same list as `/blog` (`@markii/renderer/post-list`). Live only in the preview too; with no
  posts it draws nothing for shoppers and a placeholder in the preview. In `llms-full.txt` it is a list of
  links. Insertable by the brand agent like any content block. No publish check — an empty blog is not an error.
- **Read API and the Next.js export (2026-11-25):** `GET /api/blog/posts` and `GET /api/blog/posts/{handle}`
  on the store host (§23) serve live posts only. The export has its own `/blog`, `/blog/{handle}` and
  `/blog/feed.xml` (the store's feed with its links pointed at the export), and the `blogPosts` block
  works there — so the sitemap's and `llms.txt`'s `/blog` links, which an export rewrites to itself, now resolve.

| Action | Risk | What |
|---|---|---|
| `blog.createPost` | low | `{ siteId, title, handle?, excerpt?, body?, coverImage?, coverAlt?, author?, seo? }` → a draft. Handle from the title (`-2`, `-3`… when taken) unless given (`409 handle_taken`). 5,000 per store. Undoable |
| `blog.updatePost` | low | Only the fields given; `seo` replaced whole. A **live** post's handle change leaves a redirect from the old `/blog/` address (`redirectOldLink: false` to skip). Undoable |
| `blog.publishPost` | medium | `{ postId, at? }` — now, or schedule with an ISO time. A live post keeps its date unless `at` is given. `409 checks_failed` with no text; `warnings` (cover without alt). Undoable |
| `blog.unpublishPost` | medium | Back to draft, or cancel a schedule. Undoable |
| `blog.deletePost` | medium | Drafts only — a live or scheduled post is `409`. Not undoable |

All `cms.write`, per store (D52), on no agent's allowlist. `blog_posts` travels in the store export
(D53); theme packages never carry posts. `/blog` is reserved from redirects (it always answers);
`/blog/{handle}` is not.

**Storefront forms — ✅ LIVE (2026-11-22, `docs/BUILDER.md` §15 step 12).** **Migration 0053** adds
`site_forms`, `form_submissions` and `form_blocklist` (RLS on) — applied 2026-11-22. Typed client:
`lib/api/forms.ts`. Owner decisions, 2026-11-22: **rate limits and a blocklist** for spam, **an email
per submission**, and **submissions kept permanently**.

- **A form is a definition, not design.** Fields (`text`, `email`, `tel`, `textarea`, `select`,
  `checkbox`; up to 20), button label, thank-you message and `notifyEmail`, in `site_forms`. Live at
  `/forms/{handle}` as soon as it exists; the **`form` builder block** (`formHandle`) places it on any
  page or region. The handle is fixed after creation — pages name the form by it.
- **Shoppers post a plain HTML form** to `POST /api/forms/{handle}` on the store host — no script.
  Urlencoded posts get `303` to `/forms/{handle}?status=sent|invalid|limited|refused` (with `from`, the
  page the form sat on); JSON gets `201 { ok: true }`, `400 VALIDATION_ERROR` (`details.fields`),
  `403 SUBMISSION_REFUSED`, `429 RATE_LIMITED` + `Retry-After`. Bodies over 64 KB are `413`. Unknown keys
  are dropped; every answer is re-checked against the field (required, length, one line, email shape,
  select choice).
- **Protection, in order:** per client address per store **5 / 10 min**, per store **100 / hour**
  (counted before parsing), then per sender email **3 / hour**, then the **blocklist** — an address or a
  domain (`@example.com`, subdomains included) — checked against the first email field before anything
  is stored or mailed. A blocked sender is told only "This message could not be sent." Limits override
  with `FORM_RATE_LIMIT_IP` / `_EMAIL` / `_STORE`; counter keys hold hashes.
- **Stored, then emailed.** The row is written first; then, if the form has `notifyEmail`, Markii's
  platform mail sends every answer, labelled, **Reply-To the sender**. The outcome is on the row:
  `sent`, `failed` + `notifyError`, `off`, or `pending` mid-send. A mail outage costs an email, never a
  submission.
- **Kept permanently.** Nothing expires a submission. Each row keeps the form's handle, name and every
  field's label as sent, so it reads correctly after the form changes or is deleted (`formId` goes
  null). `forms.deleteSubmission` erases one — the erasure path.
- **Agents:** `llms-full.txt` shows a form block as a link to `/forms/{handle}`, never the endpoint.
  `/forms/*` pages are `noindex`.
- Reads: `GET /api/sites/:idOrSlug/forms` (with submission counts) and `…/forms/:formId` (`cms.read`);
  `GET …/form-submissions` (`?form={handle}` — finds a deleted form's too — `?q=`, `?limit=` 50/200,
  `?offset=`) and `GET …/form-blocklist` (**`commerce.read`** — customer data).

| Action | Risk | Permission | What |
|---|---|---|---|
| `forms.createForm` | low | `cms.write` | `{ siteId, name, handle?, fields, submitLabel?, successMessage?, notifyEmail? }`. `409 handle_taken` / `limit` (50). Undoable |
| `forms.updateForm` | low | `cms.write` | Name, fields, labels, message, `notifyEmail` — live at once. Undoable |
| `forms.deleteForm` | medium | `cms.write` | `409 in_use` (`details.pages`) while any draft or live page shows it. Submissions kept. Not undoable |
| `forms.deleteSubmission` | medium | `commerce.write` | Erase one submission. Not undoable |
| `forms.blockSender` · `unblockSender` | low | `commerce.write` | Blocklist entry by address or `@domain`. `409 already_blocked`. Undoable |

Checks: `FORM_NOT_CHOSEN` and `UNKNOWN_FORM` (errors) for a form block. All three tables travel in the
store export (D53). On no agent's allowlist. **The Next.js export draws forms too** (2026-11-22): it
reads `GET /api/forms/{handle}` (§23) and has its own `/forms/{handle}` page. With
`MARKII_STOREFRONT_KEY` set, a form posts to the export's own `/api/forms/{handle}`, which forwards
from its server with the shopper's address in **`Markii-Client-Address`** — honoured **only with a
valid key**, ignored otherwise, so nobody resets their own limit by naming a new address — and brings
the shopper back to the export. Without a key the form posts straight to the store, and the shopper
lands on the store's own `/forms/{handle}` page: forwarding without a key would count every shopper
as the export's server and share one address's limit.

**Agent documents from the published design (M5, 2026-11-12).** The merchant's own published pages
now reach every document an agent or crawler reads, all from **one list** (`lib/storefront-docs.ts`):
published pages only, and **never a page whose SEO says `noindex`** — hiding a page from search
engines hides it from agents too. The sitemap lists them; `llms.txt` gains a `## Pages` section
(title, address, the page's SEO description) and a link to **`/llms-full.txt`** — new: the full text
of every listed page, home first, as Markdown (the llms.txt convention's full-text companion),
rendered from the published tree with the same bindings, visibility and catalogue as the HTML
(`packages/renderer/src/to-markdown.ts`; product listings come out as links with price and stock).
`agent.md` points at it by page name. `llms-full.txt` is gated like `llms.txt` (agent discovery off
or the store halted → `404`), `404`s when no page is published, and is logged as agent traffic.

**Structured data**: every builder page carries `WebPage` (name, description, URL, `isPartOf` the
store), an `FAQPage` from its FAQ blocks, and an **`ItemList` per product listing a shopper can see**
— grids, featured products, repeaters (§6's "commerce blocks must implement jsonLd", built). Hidden
blocks contribute nothing. Templates add no `WebPage`, and listings of the collection a template
shows are left to the route's own `CollectionPage`. The home page — designed or fixed — carries
`WebSite` with a `SearchAction` on `/search?q=`. **Per-page SEO** gains `ogImage` (https) beside
`title`, `description` and `noindex`; pages emit Open Graph tags and a canonical link on the store's
real address. `builder.updatePage` replaces `seo` **whole** — send every field.

**Templates, regions and data binding (M4, 2026-11-03).** A **template** (`kind: "template"`,
handle `product` or `collection`) is the layout every product or collection page renders with; a
**region** (`kind: "region"`, handle `announcement`, `header` or `footer`) is shown on every
storefront page — cart, account and search included. Both are ordinary documents: their `id` is a
`pageId`, so every tree edit, undo, the checks and publish work on them unchanged, and
`GET …/pages/:pageId` serves them (with `kind`). Not customised, the storefront uses its built-in
layout — the fixed product and collection pages and header, and no announcement bar or footer.
`builder.customizeTemplate` / `customizeRegion` create one from that built-in layout (idempotent;
`created: false` returns the existing `pageId`), and **reset is `builder.deletePage`**: the
built-in layout returns at the next publish. The product route keeps emitting its own `Product`
JSON-LD, and the collection route its `CollectionPage`, whatever the template holds — a design
cannot remove what buying agents read.

**Bindings** (`node.bindings`, `{ prop: path }`) fill a prop from live data; the prop's own value is
the placeholder shown where the data is absent. **Visibility** (`node.visibleWhen`, `{ path, op,
value? }`) hides a block unless a whitelisted comparison holds — never an expression to evaluate.
Paths, conditions and repeater sources are a closed list, served as `data` on
`GET /api/builder/blocks`: `product.*` in the product template, `collection.*` in the collection
template, `item.*` inside a **repeater** (a block that draws its children once per product of
`store.products`, `collection.products` or `product.related`), `store.*` anywhere. A path of the
wrong type for its prop is `400`; a path or block whose data the document does not have
(`product.title` on a page, a Buy block outside the product template, `item.*` outside a
repeater) is a **publish-blocking** check error — `UNAVAILABLE_BINDING`, `UNAVAILABLE_CONDITION`,
`UNAVAILABLE_SOURCE`, `BLOCK_NEEDS_TEMPLATE` — and so is a product template with no Buy block
(`MISSING_BUY_BLOCK`). Check results for templates and regions carry `kind`; regions skip the
page-outline checks (no `h1` needed in a header).

New blocks: `row`, `repeater`, `productBuy` (the Add to cart island, members-only notice and x402
instructions — product template only), `productGallery` (product template only), `navMenu`
(own links, plus optionally the top-level categories and a Collections link; one that runs down shows
its name as a title unless `showLabel` is false), `storeBrand`,
`storeLinks` (search, account, cart). Block descriptions now carry `bindable` (prop → value types)
and `requiresScope`; `productGrid` gains source `"current"` (the collection being shown). The
summary gains `templates[]` and `regions[]` — `{ handle, title, id, customized, deleted,
published, previewPath }`, where `previewPath` is where to point the preview (a sample product or
published collection; null when there is none). In the preview each document's root carries
`data-mk-doc="{id}"` and the bridge sends it as `docId` with `markii:select`, so a click on the
header opens the header.

---

## 20. Disputes & chargebacks ✅ LIVE (D76, migration 0071; list and reply 2026-12-28, D165, no migration; reminders and win rates 2026-12-28, D166, migration 0090)

A customer's dispute with their bank is shown on its order, and the merchant is emailed when a reply is due. Stripe holds
the dispute, the draft and the reply; Markii copies what is needed to say that there is one, why, and by when
(`lib/payments/disputes.ts`). A lost one also returns Markii's fee and comes off net sales (§17).

`GET /api/orders/:id` carries `disputes`, newest first:

```ts
{
  id: string;                    // Stripe's
  state: "needs_reply" | "waiting" | "won" | "lost" | "closed" | "open";   // open: a Stripe status we do not know
  inquiry: boolean;              // the bank is only asking; no money has been taken
  appeal: boolean;
  reason: string | null;         // a sentence, or null when the bank gave none
  amountMinor: number; currency: string;
  replyBy: string | null;        // only while needs_reply; null then too if the bank takes no reply
  canReply: boolean;             // the reply can be sent from /dashboard/orders/disputes/{id}
  reply: { inMarkii: boolean; url: string };   // the payment at Stripe: /dashboard/payments for Markii Payments
  livemode: boolean; openedAt: string;
}
```

`GET /api/orders` carries `dispute`: the `state` of the newest one on each order, or null.

- **Fed by** `charge.dispute.created`, `.updated` and `.closed` on the Connect endpoint. An older event arriving late changes
  nothing, and the first two must be switched on there (`pnpm stripe:webhooks` checks).
- **One email per stage**, to the billing email: a bank's question, the chargeback it can become, and an appeal each have
  their own deadline. A send that fails makes the event fail, so Stripe delivers it again and the email is retried.
  At most 50 a day per organization.
- **A membership payment has no order**, so its dispute is on the list and in the email only.
- **It changes no order.** It stays `paid` until the merchant records something; Stripe refuses a refund while a chargeback is open.

### The list and the reply (D165)

| Method | Route | Permission | |
|---|---|---|---|
| `GET` | `/api/disputes` | `commerce.read` | `?group=needs_reply\|waiting\|over`, `siteId`, `page`, `limit`. What needs a reply first, nearest deadline at the top, then the newest. `{ items, total, page, limit, counts }`; `counts` is per group and ignores `group` |
| `GET` | `/api/disputes/:id` | `commerce.read` | One item, as the list has it |
| `GET` | `/api/disputes/:id/evidence` | `commerce.write` | The draft or reply Stripe holds, and what this store recorded. Asks Stripe |
| `POST` | `/api/disputes/:id/files` | `commerce.write` | Multipart `file` → `201 { id, name, sizeBytes }`. PDF, JPG or PNG by its first bytes; 4 MB, which is also the limit for one reply's files together. Goes straight to the merchant's Stripe account |

An item is the shape above plus `orderId`, `orderNumber`, `membership`, `store: { id, name } | null` and the order's `email`. A dispute whose store
was deleted has no store, and only someone who reaches every store sees it.

```ts
// GET /api/disputes/:id/evidence
{
  problem: "stripe_not_connected" | "stripe_unavailable" | null;   // Stripe's copy could not be read
  block: "waiting" | "over" | "appeal" | "network_fee" | "no_reply_taken" | "unknown" | null;   // why no reply can be sent here
  pastDue: boolean; drafted: boolean;
  saved: Evidence;               // a file's value is its Stripe id
  files: { [field]: { id, name, sizeBytes } };
  suggested: Evidence;           // from this store's records; a field nobody recorded is absent
  recommended: EvidenceField[];  // what matters for the reason given, in order
  whatToShow: string;
}
```

| Action | Risk | |
|---|---|---|
| `disputes.saveEvidence` | medium | `{ disputeId, evidence }`. Saves a draft. A blank value clears a field; one left out is kept |
| `disputes.submitEvidence` | **high, step-up** | Same input, over the draft, and sends it. **Once, for good**, so a token or an agent can only propose it |

- **The fields are Stripe's evidence fields** (`lib/payments/dispute-evidence.ts`, with their labels, kinds and limits: 20,000 characters for a
  long text, 150,000 for all text).
- **Stripe holds the draft and the reply; Markii stores neither.** A draft started in Stripe is the same draft. The change
  history keeps the names of the fields, never what they said.
- **`submit` is always sent**, because Stripe takes a missing one as true.
- **Before sending**, Stripe is asked whether a reply was already made, and each file is checked. **When its answer is lost**, the dispute is read
  again, so the merchant is told that it was sent, that it was not, or that nobody knows.
- `409` with `details.reason`: a `block`, `stripe_not_connected`, `empty`, `file_missing` or `files_too_big`.
- **Open while Markii's own bill is unpaid**, the upload included: the bank's deadline does not wait. A suspended account replies in Stripe.
- **Answered in Stripe only**: appeals, and `noncompliant` disputes, because each has a fee to see first. Accepting a dispute is done there too.
- **What is suggested is only what was recorded**: items, addresses, live shipments, downloads with their IP address, licence keys, emails sent,
  refunds and earlier paid orders. Markii does not record the address a shopper pays from, so that field is never suggested.

**Chargeback Assist (D166, migration 0090, applied)** is the paid part: Scale and Enterprise include it, anyone else can add it (§17).

- **Reminders** 3 days and 1 day before the deadline, by the hourly job (§25). `disputes.remindedAt` is when the last one went; whether one is due is
  worked out from the deadline each time (`reminderDue`), so a deadline that moves brings its own.
- **`GET /api/disputes/results`**, `commerce.read`, `?siteId=`: how the disputes opened in the last 12 months ended. Live payments only.
  `{ from, won, lost, replied: { won, lost }, unanswered, open, closed, reasons[], money[] }`. A bank's question that closed is `closed`, neither won
  nor lost. `403 ADD_ON_REQUIRED` with `details.addOn` without the add-on. MCP: `read_dispute_results`.
- `disputes.replied` comes from Stripe's own count of replies, so one sent in Stripe counts. Null, on a dispute that ended before 0090, is not known
  and is in neither `replied` nor `unanswered`.

**Not built:** Visa's Compelling Evidence 3.0, and the
`buyerAuthorization` record of §13 for orders an agent placed. The list and the reply are free on every plan (D165).

**Rail honesty.** x402/USDC settlements are irreversible and have no chargeback path, so none appears here. Never show a
chance of winning, and never send a reply nobody confirmed.

---

## 21. Agent Ops add-on — superseded by §27 (D47, 2026-10-15)

**The built version is §27**, under `/api/agents/*`: a family of merchant agents, Catalog first, free
in beta. The remaining endpoints this section planned — `/api/agent/audit` (the org audit log, §16,
already shows every executed change), `/api/agent/settings` (risk-tier policy), and the paid add-on —
are **not built**. Full spec and safety model in **`docs/AGENT-OPS.md`**.

Three contract rules that belong here rather than only in the spec:

1. **Agent writes go through the registry, never `lib/db`; agent reads use the asker's own reach**
   — the agent gets exactly the human's permissions, validation, and audit trail, with no
   privileged path. *Amended 2026-10-15 (D47):* this said all agent tools call `/api/*`. The
   Catalog agent's reads query the database with the same tenancy helpers the routes use, narrowed
   further to the person's `storeIds`, because the dashboard's shapes cost tokens on every turn;
   writes remain dry runs through `invokeAction`, and execution is a person's.
2. **Every mutation is a proposal first.** High-risk capabilities (pricing, discounts, publishing,
   bulk edits, channel config) cannot be configured to auto-execute.
3. **Retrieved content is data, never instruction.** Product descriptions, imported catalogs,
   customer notes, and form submissions are untrusted input; tool authorization never depends on
   anything the model read.

---

## 22. Action registry & MCP — ✅ LIVE (registry, undo, MCP tools · prompts · resources)

Markii is **agent-native**: humans and agents operate the product through the same actions,
permissions, and audit trail. Architecture in `docs/BUILDER.md` §2–3. This section is the contract.

**The registry primitive lands in Phase C, with the first commerce mutations** (revised
2026-07-29) — not with the builder in D, and certainly not with the chat UI in F. Agent-nativeness
cannot be retrofitted onto a mutation layer that assumed a single UI caller, and routing Phase C's
mutations through the registry from the start avoids refactoring every one of them later. Phase D
adds builder actions and the MCP server on top; Phase F adds the chat product. See
`docs/BACKEND.md` §1.

### Status — ✅ LIVE (registry, invoke, dry-run, audit, undo)

**As of 2026-07-31 the registry is wired end to end.** `GET /api/actions` (filtered to what the
caller may invoke), `POST /api/actions/:id` (with `?dryRun=1`), and `GET /api/actions/invocations`
are live. **39 actions are defined** across `lib/actions/definitions/` — `catalog.*`,
`collections`, `customers.*`, `delivery.*`, `discounts.*`, `email.*`, `inventory.*`, `orders.*`,
`readiness.updateIssues`, `shipping.*`, and `tax.updateSettings` — and they are the **only** way
those mutations happen.

**Note the invoke response is `dryRun`, not `auditId`** (`lib/actions/types.ts`): the JSON example
below predates the implementation on that field. The frontend client is `lib/api/actions.ts`.

Verified behaviour: a dry run returns the full diff and writes nothing (not even an audit row);
failures are audited while dry runs are not; an `analyst` token is refused a write action **and**
does not see it in the registry listing; cross-tenant invocation is a `404`; and each org's audit
log contains its own invocations only, including its own refused attempts.

#### Undo — ✅ LIVE (2026-08-18)

`POST /api/actions/:id/undo`, body `{ invocationId }`. The MCP server remains planned.

**An undo is a new forward invocation, not a rollback.** The transaction committed long ago, so the
only honest way back is to make the opposite change now — which means undo re-checks the action's
permission, re-demands step-up, re-validates the input, and is itself audited. A merchant who has
lost `catalog.write` since cannot undo their way back into the catalog.

**`undoable` stopped being a claim.** It is tied to a new `inverse()` on the definition, and
`defineAction` refuses a definition that declares one without the other. `inverse` is **pure and
synchronous** — it may read only the audit record (input, result, diff), never the database — so an
action is undoable exactly when its own record contains enough to reverse it. Seventeen actions
carry one. Four that used to say `undoable: true` were wrong and now say `false`:

| Action | Why it is not undoable |
|---|---|
| `customers.update` | Its own `redactInput` and `[redacted]` diff — correctly — destroy the values an undo would restore. Keeping PII in a long-lived audit row to enable undo is the wrong trade |
| `memberships.revoke` | Nothing can clear `revokedAt`; `memberships.grant` would compute a *new* expiry and hand back a different membership. Wants a `memberships.unrevoke` action |
| `readiness.updateIssues` | Prior status is not recorded, and one `action` covers up to 500 ids that may have been in different states |
| `catalog.setProductOptions` | Already `false`; listed because it is the fourth the audit found |

**Refusals are all `409` with `error.details.undo`:** `already_undone`, `no_inverse`,
`not_representable` (this *particular* invocation — a `memberships.grant` that extended rather than
created), `failed_invocation`, and `conflict`. Only `conflict` is worth retrying, and only after a
human sees `error.details.conflicts`.

**A changed field is a conflict, not a silent overwrite.** The check dry-runs the inverse and
compares its `before` against what the original recorded as `after`, so the current state is read by
the same code that would do the writing. It narrows the window; it does not lock the row. Actions
opt out with `conflictCheck: "none"` where the check is meaningless or wrong — `inventory.adjust`
most of all, since the level is a sum over an append-only ledger and the opposite entry is correct
whatever sold in between. Refusing there would refuse exactly when a merchant reaches for undo.

Two diffs were **fixed** rather than worked around, because an inverse can only read what was
recorded: `catalog.setCollectionProducts` stored `before: null` (nothing to restore), and
`delivery.revokeDownload` stored the *reason* under a path called `revokedAt`. `memberships.grant`
now records `granted` separately, because `endsAt: null` cannot distinguish "no membership existed"
from "one existed and never expires" — and revoking on the second takes away access the grant never
gave.

The audit row links both ways: `undoneBy` on the original, `undoOf` on the undo (migration `0034`).

#### 🔴 `GET /api/actions` was answering `500` — fixed 2026-08-18

Found by the undo tests, which read `undoable` off this endpoint. `discounts.create` and
`discounts.update` accept `z.coerce.date()`; a `Date` has no JSON Schema representation and zod's
default for an unrepresentable type is to **throw** — so one field in one action emptied the
registry for **every caller holding `commerce.write`**, which is every owner and admin. The endpoint
an agent discovers Markii through returned nothing at all, and nothing was watching it: the
integration suite invoked actions by id and never listed them.

Dates are now described as `{ "type": "string", "format": "date-time" }`, which is what the wire
format actually is. Not `{}` — that is what zod's `unrepresentable: "any"` produces on its own, and
it says "anything goes", so an agent reading it would not know a date was wanted. A confident wrong
answer is worse than a loose one. Covered by `lib/actions/registry.test.ts`, which describes every
registered action.

### Historical note — why the primitive shipped before the routes

**The `defineAction` primitive exists** in [`lib/actions/`](../lib/actions/) as of 2026-07-30, with
its audit table (`action_invocations`, migration `0001`). What it provides today:

- `defineAction` / `getAction` / `allActions` / `describeAction` — the registry, with `input`
  exported as JSON Schema so an agent can call an action it has never seen.
- `invokeAction(id, input, { actor, dryRun })` — one pipeline: permission check → zod parse →
  transactional run → audit write. **Dry run is the real action inside a transaction that is rolled
  back**, not a parallel "what would happen" implementation, because a second implementation drifts
  from the first and a proposal that does not match its execution is worse than no proposal.
- `ctx.effect()` — side effects the database cannot roll back (email, Stripe) queue here and flush
  only after commit, so a rolled-back or dry-run action never sends anything.
- Authorization is **injected** via `setAuthorizationResolver`. Until Phase A installs the real one,
  the resolver **denies everything**.

> The paragraph that stood here said "there are no action definitions, and the endpoints below are
> unrouted" — written before §16, and never removed. There are 59 definitions and every endpoint
> below is routed; `GET /api/actions` lists them. Corrected 2026-09-14.

**Existing §1–8 routes still mutate directly.** They are converted in Phase A, which re-scopes every
one of them for tenancy anyway — doing it twice would be the more expensive path.

### The primitive

An action is defined once and becomes every surface at once — UI mutation, HTTP endpoint, agent
tool, MCP tool, CLI:

```ts
defineAction({
  id: "builder.setNodeStyle",
  description: string,             // written for an agent as much as a human
  input: ZodSchema,                // single source of validation truth, everywhere
  permission: "cms.write",         // checked server-side regardless of caller
  riskTier: "read" | "low" | "medium" | "high",
  undoable: boolean,               // records an inverse; powers human undo AND agent rollback
  run(input, ctx): Promise<Result>,
});
```

### Endpoints

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/actions` | Registry: id, description, JSON schema, permission, risk tier. Filtered to what the caller may invoke |
| `POST` | `/api/actions/:id` | Invoke. Same validation, permissions, and audit for every caller |
| `POST` | `/api/actions/:id?dryRun=1` | Return the diff an invocation *would* produce, without writing. A **query flag on the invoke route**, not a `/dry-run` sub-path — one handler, so the preview cannot drift from the execution |
| `POST` | `/api/actions/:id/undo` | ✅ Invert a prior invocation by `invocationId`, when `undoable`. Runs the inverse as a **new** invocation — same permission, same step-up, its own audit row |
| `GET` | `/api/actions/invocations` | Audit trail: actor (`user` \| `agent` \| `token`), input, result, `occurredAt`. Requires **`org.audit`** — same gate as `/api/org/audit`, since both read one table |
| `ALL` | `/api/mcp` | ✅ MCP server — **tools** (every registry action the token's role allows, plus the `read_*` tools below), **prompts**, and **resources** (`resources/list`, `resources/templates/list`, `resources/read`). Stateless JSON-RPC over `POST`; `GET`/`DELETE` are `405`. **Token-only auth** (rule 6) — a session cookie is refused. **Rate limited** at 120 req/min per token (`429` + `Retry-After`, fails open); the same token on the REST routes has its own 300/min budget (§16, 2026-09-15). Setup: `docs/MCP.md` |

Invocation response:

```json
{ "invocationId": "inv_8f2a", "ok": true, "result": { },
  "diff": [ { "entity": "page", "entityId": "pg_1", "path": "tree.n_18.styles.sm.paddingY",
              "before": "8px", "after": "24px" } ],
  "undoable": true, "auditId": "aud_411" }
```

### Contract rules

1. **Actions are the only mutation path.** No route handler mutates state directly — otherwise the
   agent and the UI drift apart, which is the failure mode this whole design exists to prevent.
2. **`dry-run` is how proposals are built.** The agent proposal flow (§21, `docs/AGENT-OPS.md`) is
   `dry-run` → render diff → human approves → invoke. No separate proposal engine.
3. **Risk tier governs execution, not the caller's confidence.** `high` actions (publishing,
   pricing, discounts, custom code, bulk edits) always require human approval and cannot be
   configured to auto-run. ✅ **Enforced in `invokeAction` as of 2026-09-07** — until then this was
   only *advertised* (`describeAction` publishes `requiresHumanApproval`) and nothing refused the
   call, which was survivable while the money-moving subset also demanded step-up and became
   untenable the moment MCP made a token the front door: **tokens are exempt from step-up**, so both
   gates were absent for exactly the caller this rule is about. A `token` or `agent` invoking a
   `high` action now gets **402-shaped `HUMAN_APPROVAL_REQUIRED` (403)**; `system` is exempt because
   the billing sweep runs `billing.invoiceAssessments`, which is `high`, at 03:00 with nobody to
   approve it. **Dry runs always pass** — rule 2 makes proposing the point.
   **An `agent` actor may not execute at any tier** (2026-10-15, D47) — `HUMAN_APPROVAL_REQUIRED`
   for a non-dry-run agent invocation of anything, so merchant agents only ever propose. Tokens
   keep their below-`high` writes: a token is the merchant's own integration.
4. **Identical permissions for humans, agents, and tokens.** An agent can never do something the
   staff member behind it could not.
5. **Every invocation is audited** with actor identity, whether it came from a click, a chat turn,
   an MCP client, or CI. ✅ **Including the refusals, as of 2026-09-07** — permission denials,
   `HUMAN_APPROVAL_REQUIRED`, step-up, account standing and rejected input all threw above the block
   that wrote failure rows, so until then the log held failures from inside an action's `run` and
   nothing else. A refusal raised before validation records **no input**: `redactInput` is written
   against the parsed shape, so raw input cannot be safely stripped of a secret, and a marker says
   why the payload is absent. **Dry runs record nothing at all**, refusal included — a proposal
   changed nothing, and filling `?ok=false` with proposals would bury the real refusals.
6. **MCP tokens are scoped and role-bound** (§16), never a user's session cookie. Enforced by
   `mcpAuthContext`, which reads a bearer token only — `requireAuthContext` accepts either and is
   deliberately *not* used here, because a cookie is ambient and anything running in the merchant's
   browser would inherit their whole session with nothing scoped to revoke.

### MCP server — ✅ LIVE (tools), 2026-09-07

**Connecting a client is documented in `docs/MCP.md`** — token roles, Claude Code and Cursor config,
the dry-run approval flow, and troubleshooting. The role a token is minted with decides how many
tools the client sees (10 for `analyst`, 26 for `catalog_manager`, 68 for `administrator`), so the
narrowest workable role is both the safer and the more usable choice.

Stateless Streamable HTTP: one `POST /api/mcp` speaking JSON-RPC 2.0 (`initialize`, `ping`,
`tools/list`, `tools/call`, notifications, and batches). No session id and no SSE stream, which fits
a deployment with no persistent process; `GET` answers `405` rather than an empty stream a client
would wait on forever. Hand-rolled rather than taking `@modelcontextprotocol/sdk`, whose transport is
written against Node's `http.ServerResponse` — revisit that if sessions or sampling are ever wanted.

**Tool names replace dots with underscores** (`catalog.updateVariant` → `catalog_updateVariant`),
because several clients reject a dot. The mapping is reversible only while no action id contains an
underscore, which is asserted by a test rather than assumed.

**`_dryRun: true` is a reserved argument** injected into every tool's schema — dry run is a property
of how an action is invoked, not of what it takes, which is why it is a query flag on the HTTP route
too.

**An action's refusal is a tool error (`isError: true`), never a JSON-RPC error.** A protocol error
says "the server could not process your message", which a model cannot act on; a tool error puts the
reason in the transcript where it can read "high-risk, dry-run it" and do that. Zod validation
failures go the same way — that is the most common thing a model gets wrong, and reporting it as a
transport fault hides the field name it needs.

**Read tools are live** (`lib/mcp/reads.ts`): `read_store` · `read_sites` · `read_products` ·
`read_product` · `read_categories` · `read_collections` · `read_customers` · `read_customer` · `read_orders` ·
`read_order` · `read_readiness`, and since 2026-12-22 `read_readiness_issues` · `read_inventory` ·
`read_locations` · `read_digital_assets` · `read_discounts` · `read_shipping_zones` ·
`read_membership_tiers`, the site builder's `read_design` · `read_page` · `read_blocks` ·
`read_design_checks` · `read_design_versions` · `read_saved_blocks`, and `read_posts` · `read_post` ·
`read_forms` · `read_redirects` · `read_translations` · `read_translation`, and since 2026-12-28 `read_channels` ·
`read_sales_funnel` · `read_store_searches` · `read_test_scenarios`. They are **not registry actions** — every invocation through the
registry writes an `action_invocations` row, and a browsing agent would bury the audit log. Each
forwards to the real `GET` handler **with the caller's own `Authorization` header**, so org scoping,
the permission check and the serializer are the dashboard's own and a read tool can never see more
than the same token would over HTTP. Reads are listed **first** and carry `readOnlyHint: true`; they
take no `_dryRun`, and a test asserts they write no audit row.

**Every id a write tool takes is readable, or has a written reason not to be** (2026-12-22). The rules
given to an agent say never to guess an id, yet the builder, blog, discounts, shipping and others had
write tools and no read, so guessing was the only option. `lib/mcp/reads.test.ts` now fails when an
action takes an id nobody has decided about. Left out on purpose: Markii's own billing, sending domains,
the theme marketplace, storefront keys, and form messages (personal data written by strangers).
`read_readiness` only counts issues; `read_readiness_issues` names them. Results are compact JSON, and
two drop weight the route carries: `read_blocks` omits `editorPanel`, `read_page` the live copy of the
tree. A missing required argument is refused by name.

`read_store` is backed by **`/api/org`, not `/api/me`** — `/api/me` calls `requireSession()` rather
than `requireAuthContext` and so answers **401 to every API token**, which is worth knowing before
reaching for it anywhere else.

✅ **`resources/*` is LIVE (2026-09-07)** — `resources/list`, `resources/templates/list` and
`resources/read`, with `resources: { subscribe: false, listChanged: false }` advertised at
`initialize`.

**A resource is context a client pins; a tool is a query a model runs.** Keeping the set small is
what preserves that difference — mirroring every read tool as a resource would give a model two ways
to ask one question and no rule for choosing. A unit test fails if the resource list ever grows past
the read-tool list.

| URI | | |
|---|---|---|
| `markii://store` | The org: plan, entitlements, **billing currency** | `application/json` |
| `markii://sites` | The storefront index — the slugs the templates take | `application/json` |
| `markii://conventions` | Minor units, read-before-write, and which refusals are by design | `text/markdown` |
| `markii://site/{slug}/llms.txt` | What a shopper's agent reads at that store | `text/plain` |
| `markii://site/{slug}/agent.md` | That store's agent protocol document | `text/markdown` |

**The two org-level resources forward to the same handlers the read tools use**, carrying the
caller's own `Authorization` — so `markii://store` and `read_store` are the same bytes and cannot
disagree. **`markii://conventions` is the prompts' own preamble**, from one constant: a client that
pins the document and a client that runs a prompt must not be told different rules.

**The per-site documents render through `renderLlmsTxt` / `renderAgentMd`, the same functions the
storefront routes call** (`lib/storefront-docs.ts`, extracted for this). An integration test asserts
the resource is **byte for byte** what `/_sites/{slug}/llms.txt` serves — before the extraction they
were two assemblies of the same options, and a resource that drifted would have shown a merchant a
document their store does not publish. Neither renderer logs traffic: a merchant reading their own
document is not an agent crawl, and counting it would inflate the analytics they use to judge
whether agents find them.

**They have no authenticated route to forward to, so they are scoped with `ownSitesForStaff`** — the
same org-then-`storeIds` intersection `GET /api/sites` applies. A slug outside that scope answers
**exactly as a slug that never existed does**, so the response cannot be used to discover whose store
exists. **No permission beyond that scoping, deliberately**: the same bytes are served
unauthenticated on the storefront's own domain, so a role gate here would imply a confidentiality the
document does not have.

**A store that publishes no agent documents is refused with the reason** — agent discovery off, or
paused/on a billing hold — rather than rendered anyway. The storefront 404s in both cases, and
handing over a document the store does not serve is the shape of claiming something happened when it
did not.

**An unknown URI answers `-32002`**, the code the MCP spec names for it, not the `NOT_FOUND` an
unknown *prompt* raises — a client can then tell "no resource there" from "your request was
malformed". **`subscribe` is advertised as `false` and that is a refusal to overclaim**: the server
is stateless, holds no connection to push down, and would never send the notification a subscription
promises.

---

### `GET /api/cron/receipts` — ✅ LIVE (D85, §24)

Hourly at `10 * * * *`. Sends again the order confirmations and download links that never left (`lib/email/receipt-retries.ts`):
the provider refused, the store was over its daily limit, or checkout stopped before sending. Tried about 1, 2, 4, 8, 16, 32
and 64 hours after the order, then dropped. Mail that was accepted, bounced or suppressed is never tried again, and neither is
an order that was cancelled or refunded in full, or a suspended or closed account's.

After four hours the merchant is emailed, one email per store listing its orders, and each order is told about once.
**The same job tells the merchant about order mail that came back** (D147, 2026-12-27, `lib/email/undelivered.ts`): the customer's
mail server returned it, or it was withheld because earlier mail to that address was. One email per store listing its orders, once
per order and address, for mail from the last three days. Nothing is sent about an order cancelled or refunded in full, one whose
address has been corrected, or one whose email has since gone out.

Only a success is added to the order's timeline. Mints no actor. Answers `{ due, sent, failed, told, problems[] }`.

### `GET /api/cron/tax-filing` — ✅ LIVE (D121, §18.6)

Hourly at `25 * * * *`. Puts on the merchant's Stripe Tax report the sales and refunds that should be there and are not
(`lib/commerce/tax-filing.ts`), from 15 minutes to 89 days old: Stripe drops a calculation after 90. Each is tried hourly on
its first day, then daily. A refund waits for its sale. An account whose first five all fail is left until the next run, and so
is everyone once Stripe itself has not answered five times in a row.

After a day the merchant is emailed what is missing and why, at most one email a day, and each order gets one internal note;
another says when it is recorded. Mints no actor. Answers `{ due, recorded, failed, told, problems[] }`. No migration.
**The first run records everything missing from the last 89 days.**

### `GET /api/cron/membership-reminders` — ✅ LIVE (D116, D117, §18.9, migrations 0081 and 0082)

Hourly at `30 * * * *`. First sends again the joining emails that did not go out (60 seconds at most), then emails members who
started free or at a lower first price, a week before their first full payment (200 seconds at most, soonest charge first). Reads
each one's subscription from Stripe, on the merchant's account. Mints no actor.

Answers `{ joined, reminders, problems[] }`, each of the first two `{ due, sent, failed }`, or null if it stopped with an error. `due` counts everyone looked for, including those a store being offline passes over.

### `GET /api/cron/low-stock` — ✅ LIVE (D81, §24, migration 0074)

Hourly at `50 * * * *`. Emails merchants what has run low or sold out since the last run (`lib/email/low-stock.ts`).
Mints no actor. Stops starting new stores after 200 seconds; the order is random, so the same ones are never always last.

Answers `{ stores, sent, failed, problems[] }`.

### `GET /api/cron/dispute-reminders` — ✅ LIVE (D166, §20, migration 0090)

Hourly at `15 * * * *`. Emails accounts with Chargeback Assist 3 days and 1 day before a dispute's deadline, one email an account a run
(`lib/payments/dispute-reminders.ts`). Mints no actor. Stripe is asked first, so nobody who has replied there is chased; if it does not answer, the
reminder still goes. A failed send is tried again by the next run. Appeals, and closed or suspended accounts, are left out.

Answers `{ accounts, disputes, sent, failed, problems[] }`.

### `GET /api/cron/google-sync` — ✅ LIVE (D69, §8)

Hourly at `20 * * * *`; each organization is due once a day. Sends its products to Google again through the same page
function as the Sync button (`lib/google-merchant/run.ts`), once a person has synced it once. A run stops starting new
pages after 200 seconds and an organization after 10 pages; the next hour carries on from the saved product. A failure that
clears up by itself is retried within the hour and not shown; any other is written to the connection's `message` and
retried a day later. Skips accounts whose stores are offline. Mints no actor and writes no audit rows. `?orgId=` runs one.

Answers `{ due, finished, unfinished, stopped, problems[] }`.

### `GET /api/cron/account-erasure` — ✅ LIVE (D70, §16)

Daily at `0 4 * * *`. Deletes the data of accounts closed 30 days ago (`lib/account/erase.ts`): memberships at Stripe, the
Markii plan, domains, sending domains and files first, then every row in one transaction. A step that fails leaves
everything in place for the next night, until 60 days after closing, when the data goes anyway. Problems are emailed to
the sign-up review address. A suspended account waits. `?orgId=` runs one.

Answers `{ due, erased, waiting, problems[] }`.

### `GET /api/cron/storage-cleanup` — ✅ LIVE (D71)

Daily at `0 5 * * *`. Deletes stored files that nothing uses (`lib/storage/cleanup.ts`):

- **Photos** 30 days after they were stored, when no table mentions them and no change recorded in the last 30 days does.
  Undoing an older change can therefore bring back an address whose photo is gone.
- **Theme, Next.js and store exports, and theme files uploaded but not imported**, after 2 days. Their links last a day at most.
- **Sold files and marketplace themes** no row holds, after 2 days.
- **Documents given to an agent** (§27), 30 days after they were attached, whatever still mentions them.

A path it does not recognize, or a folder of an organization not in this database, is left alone and counted. If the
database cannot be read, nothing is deleted. Runs stop after 200 seconds and start again the next night. Mints no actor.
`?dryRun=1` counts and deletes nothing; `?orgId=` looks at one organization.

Answers `{ ok, stores: [{ bucket, checked, deleted, bytes, unrecognized, finished, problem? }] }`.

### `GET /api/cron/payments` — ✅ LIVE (D75, migration 0070)

Hourly at `40 * * * *`. Finds card payments that went through and left no order (`lib/commerce/lost-payments.ts`): it asks
Stripe about each checkout that never completed, at about 1, 4, 16 and 64 hours after it was opened, for 7 days. Paid in full, it
makes the order through the same `completeCheckout` the webhook uses, receipt included, and never twice. Paid a different
amount, it makes none and emails the merchant once. **A bank payment on its way is asked about every hour, however old** (D169,
§18.4), and this job sends the emails about it. It covers card orders, not membership renewals, which rely on Stripe's own
retries. Mints no actor. `?orgId=` checks one organization.

It also gives back in the ledger what expired checkouts held (D78), whatever `?orgId=` says. `holdsReleased` is `null` if
that failed.

Answers `{ ok, checked, recovered: [orderId], unmatched, failed, pendingTold, problems[], holdsReleased }`.

### `GET /api/cron/job-report` — ✅ LIVE (D75, migration 0070)

Daily at `0 11 * * *`, after the nightly jobs. Emails Markii (`JOB_REPORT_TO`, else `CONTACT_TO`) what went wrong since the last
report that was sent: jobs that failed, were cut off or did not run when they should have; Stripe events that failed or never
finished; payments with no order; and errors on the site. **On a good day it sends nothing**, so it cannot say that it did not run itself.
`?dryRun=1` answers what it would say and sends nothing.

Answers `{ ok, findings: [{ title, lines[] }], sent, problems? }`.

**Errors on the site** (D151, 2026-12-27; migration 0085, applied) are the ones nobody planned for, from any page or
route on the live site: where, what, and how many times. Kept in `server_errors` by the hour for 90 days, with emails, ids,
addresses and quoted values taken out. **One where shoppers pay is also emailed at once** to the same inbox: the cart and checkout,
and Stripe not answering when a payment is opened. The same error is emailed at most once in six hours, and five alerts an hour at
most. A refusal, bad input or a declined card is not an error. Both need `RESEND_API_KEY` and `EMAIL_FROM`.

**Every scheduled job runs inside `recordRun`** (`lib/cron/runs.ts`), which writes a `job_runs` row before the work and how it
went after it; rows are kept 90 days. A request with a query string is a person retrying something and is not recorded. A new job
is added to `JOBS` (`lib/cron/jobs.ts`) as well as `vercel.json`; a unit test holds the two together.

### `GET /api/cron/exchange-rates` — ✅ LIVE (D134)

Nightly at `0 1 * * *`. Saves the European Central Bank's latest reference rates (`lib/billing/exchange-rates.ts`, table
`exchange_rates`), which turn each sale into US dollars. Answers `{ publishedOn, currencies, problems[] }`. If the bank does
not answer, or sends a file that is cut short, the saved rates stay in use and the daily report says so; it also names any
currency with no new rate for a week. Checkout reads only what is saved.

### `GET /api/cron/t12-rollup` — ✅ LIVE (§4.5)

Nightly at `0 2 * * *`. Refreshes `t12_net_sales`, the cache of each merchant's sales since January 1 that the live meter reads (D120).

**It changes no merchant-facing state**, which is why it authenticates with `CRON_SECRET` and then
mints **no actor at all** — no registry action, no money, no access, no mail. `/api/cron/billing` is
the only job that needs a `system` actor, because it bills people.

**A cache that cannot report a wrong number.** Rows carry `computedAt`; the meter refuses anything
older than 26 hours or from another year, falls back to the exact sum it used before the cache existed, and reports
`yearAsOf` (null = summed live) so the two can never be confused. A job that silently stops therefore
costs a query rather than correctness.

Scheduled an hour ahead of the monthly billing sweep so that on the 1st, period close compares
against a cache written an hour earlier. That is a convenience, not a dependency: `closePeriod`
always recomputes from records, and the drift check reports rather than repairs.

**Since 2026-09-13 it also sweeps expired rate-limit counters** — rows whose window ended more than a
day ago, which are inert (the next request would reset them in place anyway). This is the nightly job
that changes no merchant-facing state, and the auth limits key on hashed addresses, so a
credential-stuffing run is a stream of rows nothing would otherwise remove. In its own `try`, so a
failed sweep cannot fail the rollup or vice versa; reported as `countersSwept`, `null` if the sweep
itself failed.

**Since 2026-12-24 it also deletes unclaimed uploads** (§18.8, D62): files sent to storage that no
`finish` ever turned into something to sell, once nobody can still be sending them. Reported as
`uploadsSwept`, `null` if the sweep itself failed.

**Since 2026-12-25 it also clears out old records** (D77, `lib/cron/old-records.ts`): page views past 13 months are
deleted, and the contents of Stripe events past 90 days are emptied, keeping the event's id, type, status and detail. In
batches of 5,000 for at most a minute; the rest goes the next night. Reported as `oldRecords`
(`{ pageViews, stripeContents, finished }`), `null` if it failed, which the daily failure email then names.

**And abandoned carts past what their store chose** (D80, `lib/cron/old-carts.ts`, §24), as `oldCarts` (`{ deleted, finished }`,
`null` if it failed). Deleting a cart deletes its checkouts, so one is left alone while a checkout of it was paid, was paid
the wrong amount, or still holds stock: with the hold's record gone, the ledger would count that stock as held for good.

Answers `200` with `{ orgsConsidered, orgsRolledUp, orgsFailed, failures[], orgsPruned, countersSwept, uploadsSwept, oldRecords, oldCarts }` even when
individual orgs fail — a non-2xx would make Vercel retry the whole sweep to reach the one that
failed. **`orgsFailed` is the number to watch**: an org that keeps failing keeps its old row until it
ages out, after which the meter goes back to summing live, correctly and invisibly.

---

## 23. Storefront routes (FYI — do not build these)

Owned by the backend; listed so the frontend can link to them (e.g. "view live site",
preview tabs):

| URL (on the site's domain) | What it serves | Status |
|---|---|---|
| `/` | server-rendered HTML catalog | ✅ LIVE |
| `/c/{categorySlug}` | category page. **`/`, categories and collections show 48 products a page** (`?page=2`, D142); `404` past the last. An exported Next.js store does the same (D144) | ✅ LIVE |
| `/p/{productSlug}` | product page + JSON-LD | ✅ LIVE |
| `/search?q=…` | search results page — a plain `GET` form in the header, no island; `noindex` regardless of the site setting | ✅ LIVE (2026-09-13, G6) |
| `/api/search?q=…` | the same search as JSON, for agents (§18.4 table) | ✅ LIVE (2026-09-13, G6) |
| `/llms.txt` | LLM-readable store summary; lists the store's published pages (§19 M5) | ✅ LIVE |
| `/llms-full.txt` | the full text of the store's published pages as Markdown, home first; noindex pages left out; `404` with none published or agent discovery off | ✅ LIVE (2026-11-12, §19 M5) |
| `/agent.md` | agent protocol + purchase instructions: by card through `/api/cart` and `/cart?recover={token}`, in the product's own currency (D57, 2026-12-21), and x402 on Base Sepolia (a test network) | ✅ LIVE |
| `/sitemap.xml` | sitemap — catalogue, collections, and published builder pages except noindex ones. **Over 50,000 addresses or 3 MB it is a sitemap index** of `/sitemap.xml?part=1`, `?part=2`… (D149, 2026-12-27); a part that does not exist is `404`. Answered by the route `store-map.xml`, since Next claims the name `sitemap.xml` (fixed 2026-12-28) | ✅ LIVE |
| `/api/checkout` | x402 payment endpoint (402 challenge → settle) | ✅ LIVE |
| `/api/cart*` · `/api/checkout/session*` | cart + checkout API | ✅ LIVE (§18.4) — both rails (this row said "card rail PLANNED" for weeks after Stripe Connect direct charges shipped) |
| `/cart` | the human cart page (§18.4) — the sanctioned island; checkout continues from it | ✅ LIVE (this row said PLANNED for weeks after `app/%5Fsites/[site]/cart/page.tsx` shipped) |
| `/collections` · `/collections/{handle}` | published collections — index, and one collection as product cards with a Schema.org `CollectionPage` + `ItemList` of the product URLs. Manual order or rules evaluated per request; enabled products only; an unpublished handle is a 404 like one that never existed. Also in `llms.txt` (`## Collections`), the sitemap, and the header nav once any is published | ✅ LIVE (2026-09-14, §18.2) |
| `/pages/{handle}` | a builder page, once published — `WebPage` / `FAQPage` / `ItemList` JSON-LD, Open Graph, canonical | ✅ LIVE (2026-10-31, §19 — this row said PLANNED until 2026-11-12) |
| `/blog` · `/blog/{handle}` · `/blog/feed.xml` | the store's live posts, one post, and its RSS feed (§19 "Blog") | ✅ LIVE (2026-11-22 — this row said PLANNED until 2026-11-25) |
| `/account` · `/account/orders/{id}` · `/account/reset` | shopper account — sign in/up, orders with tracking and downloads, memberships, cancel a renewal, change or reset a password (§18.3, §18.9) | ✅ LIVE (orders and passwords 2026-12-25, D72) |

In local dev, storefronts are reachable at `http://localhost:3000/_sites/{siteSlug}/…`.

### Storefront read API — ✅ LIVE (2026-11-20, D53)

What a headless storefront — an exported Next.js app above all — reads a store from. Public,
unauthenticated, `GET` only, on the store's own host. **It adds a shape, not reach**: every field is
already public on the store's pages, so cost, ledgers, tax codes, customers and **head code** are
absent. Published design only, enabled products only, published collections only; a halted
(paused, or billing-held) store answers `404` to all four, as its pages do, and so does a request
under the builder preview. Answers `access-control-allow-origin: *` with **no**
`allow-credentials` — no response depends on a session — and `cache-control: public, max-age=60`.
Not traffic-logged: an export reads it on revalidation, not per visitor. Money is `priceMinor` +
`currency` (D50). Shapes: `lib/storefront/read-api.ts`.

**In the store's other languages** (2026-12-08, D55 / §30): every route here answers under
`/{code}/` too — `/fr/api/products` — with the merchant's translations applied wherever a page
would show them, and every `url` in that language. An unoffered prefix is `404`, as for pages.
**What a client sends back never changes**: option `name`/`values`, variant `optionValues` and ids,
form field `name`s and choice `options` are the original's in every language. What to *show* is
beside them — `options[].label` and `valueLabels[i]` on a product, `optionLabels[fieldName][i]` on a
form, each present only where a current translation exists — and a variant's `title` is the
translated one. `GET /api/store` adds `store.language`, `store.defaultLanguage` and
`store.languages[{ code, nativeName, url }]` (the store's own first; one entry for a one-language
store); its `design` carries translated document text, members-only trees still withheld.

| Route | Answers |
|---|---|
| `GET /api/store` | `{ store: { name, slug, url, themeId, agentDiscovery, purchasesEnabled, rails: { stripe, x402 }, productCount }, categories[], collections[], design }` — `design` is the **published** theme package (§19, `format: "markii.theme"`) with `savedBlocks: []` and no head code, or `null` when nothing is published (render the fixed layout) |
| `GET /api/products?limit=&offset=&ids=&categoryIds=&slug=` | `{ total, limit, offset, next, products[] }` — enabled, oldest first; `limit` default 50, max 250, a bad value clamps rather than 400s. **Filters (2026-12-27, D144):** `ids` and `categoryIds` are comma-separated ids, `slug` is one product's address. Each given applies, `total` counts what matches, and a filter naming nothing usable matches nothing, never everything. A category does not bring its subcategories: name them too |
| `GET /api/products/{slug}` | the product plus `options[]` and `variants[] { id, title, optionValues, priceMinor, available, inStock, continueSelling }` — the product page's own reads, **`blockedBy`** (`"add_on_currency"`: a required add-on is in another currency, so `inStock` is false throughout; else null, D128), plus **`requiredAddOns[] { productId, slug, name, priceMinor }`**
(2026-12-14) — add-ons the cart adds to every unit whether chosen or not, so one costs `priceMinor` (or
the variant's) **plus each of these**; show them beside the buy button. `name` is in the request's
language. **`optionalAddOns[]`** (same shape, 2026-12-17) are on offer: send the chosen ids as
`addOnIds` when adding to a cart (§18.4). **A variant is sellable when `inStock`** (2026-12-24; it was `available > 0 || continueSelling`, which is wrong for a private count): `continueSelling` is the merchant's `continue` inventory policy, which the cart has always honoured past zero while the storefront's picker called the variant out of stock; `404` for unknown or disabled. **`relatedProducts[]`** (2026-12-27, D144) are the products in `suggestedProductIds`, whole, in no order |
| `GET /api/collections/{handle}?limit=&offset=` | `{ collection, total, limit, offset, next, products[] }` (`limit` default and max 250; the paging fields since 2026-12-27, D144) in the merchant's order, rules evaluated, enabled only; `404` unless published |
| `GET /api/forms/{handle}` | `{ handle, name, fields[], submitLabel, successMessage, url, submitUrl }` — what the form's page shows; **never `notifyEmail`**. `404` for an unknown form. Post to `submitUrl` (§19 "Storefront forms") |
| `GET /api/blog/posts?page=&limit=` | `{ posts[], page, pages, total }` — **live** posts, newest first, as `/blog` lists them; `limit` default 20, max 50, a bad value clamps; a `page` past the last is an empty list with the real `pages`. Added 2026-11-25 |
| `GET /api/blog/posts/{handle}` | the post plus `body` (the Markdown subset `@markii/renderer/article` draws), `description` and `seo { title?, description?, ogImage?, noindex? }`. A draft, a scheduled post and an unknown handle are the same `404`. **Members-only (§18.9):** `locked: true`, `body: ""` and `gate { tierName, join[{ name, slug, url }] }` unless the caller holds the tier — a signed-in shopper here, or an export's server with the storefront key and `Markii-Shopper-Email` — and `cache-control: private, no-store` either way |
| `GET /api/pages/{handle}` | 2026-11-26. One published builder page: `{ handle, title, seo, url, membersOnly, requiresTierId, locked, gate, tree }`. For a members-only page `tree` is `null` and `locked: true` unless the caller holds the tier (as above), `private, no-store`. `404` for no such published page |

A product is `{ id, slug, name, url, description, summary, sku, priceMinor, priceMaxMinor, currency, stock,
inStock, continueSelling, trackStock, images, categoryId, suggestedProductIds, membersOnly, requiresTierId }`; the single-product
route adds `requiresTier: { id, name } | null`. **Stock is the ledger's for a product with variants**
(2026-12-09, `lib/commerce/live-stock.ts`) — each variant's available-to-sell, summed, none below zero —
because the legacy `products.stock` counter is never moved by variant stock and had every storefront surface,
JSON-LD and Google sync included, reading a stale number. `continueSelling` is any variant sold past zero;
**`inStock` is what the cart will answer, and the only field to decide on** (2026-12-24, D61): `stock`, and a
variant's `available`, are **`null`** when the product is not counted (`trackStock: false`) or has stock the
merchant keeps private. **`compareAtMinor`** (2026-12-28) is the price before a sale, null when there is none. With variants it is
null on the product, and each variant has its own, with its `gtin`. **A store exported before that date reads `stock` as a number and shows a private count
as sold out: export it again before turning the display off.** `/api/search` results carry the
same four fields. Pages say "Available to order" and the JSON-LD says `BackOrder` for such a product at zero
(`@markii/renderer/stock`); Google sync still says out of stock there, because Google's backorder needs a date.
**Price follows the same rule (2026-12-13):** a product with variants is priced at its **cheapest variant's**
`priceMinor`, with **`priceMaxMinor`** its dearest when they differ (else `null`, as for a product without
variants) — checkout charges the variant's price and nothing keeps `products.price_cents` in step, so listings
showed a price nobody was charged. Pages, cards, `llms.txt`, `agent.md`, `llms-full.txt` and builder product
grids show a range (`formatPriceRange`, `$16.00 – $18.00`); `/api/search` results carry both fields; Google
sync sends the cheapest. The dashboard keeps the stored price. A post is `{ handle, title, excerpt, coverImage, coverAlt,
author, publishedAt, updatedAt, url, membersOnly, requiresTierId }` — `excerpt` is what shoppers see (the
merchant's, else the body's opening words — on a members-only post only the merchant's), never the
editor's raw field. **`GET /api/store` withholds members-only pages' trees** (each such document's tree is
an empty root) and lists them in `membersOnlyPages[{ handle, requiresTierId }]`; read one through
`GET /api/pages/{handle}`. Cart and checkout for an export are the existing
`/api/cart*` and `/api/checkout/session*` — token-addressed and cookie-free for a guest, which is why
they already work headless.

### Storefront secret keys — ✅ LIVE (2026-11-20, D53) · **needs migration 0050**

How an exported store sells **members-only products and memberships**. The export's sign-in is its
owner's, so Markii never gives a shopper a credential that works off its hosts; instead the
export's **server** calls the storefront routes with

```
Authorization: Bearer mksk_live_…        # the store's secret key
Markii-Shopper-Email: ada@example.com    # optional — a shopper the owner's sign-in has verified
```

and Markii resolves the email to the store's own `customers` row (creating it on first sight, as a
guest checkout does). It happens in `currentCustomer()`, so **every** shopper gate inherits it:
adding a gated product to a cart, `assertCartAccess` at checkout, `POST /api/checkout/subscription`
(recurring memberships — the renewal webhook needs no session), and `GET /api/account/memberships` /
`DELETE …/{id}/renewal`. With a key, the request's cookies are ignored. Without one, nothing changed.

**A cart is claimed for the shopper who fills it** (2026-11-20): adding a line while a shopper is named — by session or by key — sets the cart's customer, never overwriting one. **Checkout and subscription checkout read the claim when the request names no shopper**, which is how a member sent from an export to this store's hosted cart (`/cart?recover={token}`) checks out without a session on this host. The tiers are still read at checkout, so a membership that lapsed since is refused.

| Answer | When |
|---|---|
| `401` | the key is unknown, revoked, or another store's — one message for all three. Never a silent fall-back to guest |
| `403` | the request carries an `Origin` header: a server's `fetch` sends none, so the key is in browser code. Revoke it |
| `400` | `Markii-Shopper-Email` is present and not an address |
| `401` from `/api/account/*` | a key with no shopper named — the server is a guest |

**The owner's sign-in is the trust root**: whoever holds the key can act as any customer of that
store, so the address must be one their sign-in verified. Keys are per store: `storefront.createKey
{ siteId, label }` (`high`, **step-up**, `tokens.manage`; the plaintext is returned once and the audit
row stores a placeholder — `redactResult`), `storefront.revokeKey { siteId, keyId }` (`medium`, no
step-up — a leaked key must be quick to kill, so it also works on every
account hold, a suspension included (`openOnAnyHold`)), and `GET /api/sites/:idOrSlug/storefront-keys`
(`tokens.manage`; prefix, label, `lastUsedAt`, `revokedAt`). **Ceiling:** every request from one
export server shares the storefront fair-use budget for that address (240/min), so cache reads and
send only shopper actions through the key.

**Fair use (G12, 2026-10-07).** Every storefront request — pages and storefront APIs, by hostname
or by `/_sites/{slug}` path — is counted per store and client address in `proxy.ts`. Over
`STOREFRONT_RATE_LIMIT` (default **240/min**) the answer is `429` with `Retry-After` and a plain-text
body pointing agents at `/llms.txt` and `/api/search`. **Throttle, never block**: no crawler is
refused outright, and the key is the address rather than the user agent, because a budget keyed on
`GPTBot` could be spent by anyone claiming to be it. No address (a bare origin, a dev server without a
proxy) means no throttle. Fails open. **The count is written after the response** (`waitUntil`) and a
refusal is remembered per instance until the window resets, so normal traffic pays no database round
trip in the proxy; the cost is that the request crossing the limit still gets through.

---

## 24. Email — sending domains, deliverability, suppression — partial ✅/🟡

Transport, templates, and the suppression list are ✅ LIVE, and **mail actually sends as of
2026-08-11**. Production access was granted in `us-west-2`; a live send to the SES mailbox
simulator carrying `SES_CONFIGURATION_SET` verified credentials, region, identity, and
configuration set in one call.

**SES → SNS is verified too.** Labelled simulator sends to `bounce@` and
`complaint@simulator.amazonses.com` both produced notifications, which proves the configuration set
carries `BOUNCE` and `COMPLAINT` — unreadable via the SES-scoped IAM key, so confirmed by
observation. Simulator mail affects neither reputation nor quota.

**The SNS → webhook hop is wired and confirmed as of 2026-08-15.** Topic `markii-ses-feedback`
carries one subscription — `https://markii.shop/api/webhooks/ses`, HTTPS, **Confirmed** — fed by
destination `markii-suppression-feed` on `my-first-configuration-set`, publishing **Hard bounces and
Complaints**. Hard-bounce-only matches `suppressionSignals`, which acts on `Permanent` bounces and
every complaint and ignores `Transient` ones on purpose. Verified in the console because the
SES-scoped IAM key can read none of it (no `sns:ListTopics`, `ses:ListEmailIdentities`, or
`ses:GetConfigurationSetEventDestinations`), and **nothing in the app would notice if that chain
later broke** — re-check after any AWS change.

**Without their own verified domain a merchant's mail still sends** (D44), from the storefront's
`accounts@{slug}.{ROOT_DOMAIN}` address — never bare `markii.shop`, never Resend. (This paragraph
said "no send" until 2026-10-07.)

**Sending cap (G12, 2026-10-07).** Every merchant shares one SES account's reputation, so
`sendMerchantMail` refuses a send once the org has used its daily cap over a rolling 24 hours —
after suppression, before SES. Tiers, decided in this order (`lib/email/sending-cap.ts`):

| Tier | Who | Cap/24h |
|---|---|---|
| `probation` | any account whose last 30 days crossed AWS's review rates (5% bounces or 0.1% complaints, over ≥50 sends) | 100 |
| `trial` | no plan-granting subscription | 100 |
| `new` | paying, account younger than 30 days | 1,000 |
| `established` | paying, 30+ days, clean | none |

A capped send is recorded in `email_deliveries` with status **`capped`** and reaches the order
timeline as `email_failed` with the reason. Nothing is exempt, receipts included. Derived per send,
never stored; fails open. Overrides: `MERCHANT_MAIL_CAP_*`, `MERCHANT_MAIL_ESTABLISHED_DAYS`.

**The loop has carried a real bounce as of 2026-08-16** —
`tests/integration/ses-suppression.test.ts` (gated, `MARKII_SES_TESTS=1`). A receipt to
`bounce@simulator.amazonses.com` produced a suppression row carrying its own `source_message_id`,
marked the delivery `bounced`, and the **next send to that address was refused**. That last check is
the point: a list that records bounces without stopping the retry is decoration, and the first three
assertions cannot see the difference.

A bounce suppresses only for mail **the app sent** — the webhook maps the SNS message id to an
`email_deliveries` row to find the org, and answers `{ suppressed: 0, reason: "unknown_message" }`
otherwise. So this only became testable once D44 let receipts send without a verified domain.

**Two streams, split by whose mail it is, and the split is load-bearing** (`CLAUDE.md`, G1):

| Stream | Provider | Carries | From |
|---|---|---|---|
| Merchant | **AWS SES** | order confirmations, shipping and refund notices, cancellations, digital delivery | the merchant's **own verified domain** |
| Platform | **Resend** | staff auth, invoices, dunning, contact form, platform notices | `markii.shop` |

**A completed checkout sends its own receipt** (2026-12-05). The order confirmation and, for digital
goods, the delivery email go out from `completeCheckout` after its commit — **once, from whichever
caller won the completion** (card redirect, `payment_intent.succeeded`, x402, the agent one-shot), so
the race between a webhook and a browser cannot mail twice. Each outcome lands on the order timeline
as `email_sent`/`email_failed` labelled *Checkout*. An order with no address (an agent's x402
purchase, usually) sends and records nothing. Before this, a card order sent no mail at all and an
x402 order only its delivery email; `orders.resendConfirmation` was the only way to send a receipt.
In the order's language (§30).

**Merchant mail never falls back to Resend.** A merchant's order confirmation leaving from
`markii.shop` would put their bounces on Markii's sending reputation, which is the entire reason
the two streams exist. Without a verified domain, merchant mail sends from the storefront's own
`{slug}.{ROOT_DOMAIN}` address (D44).

### `GET /api/settings/email` — ✅ LIVE (`org.read`)

```ts
{
  customerEmail: {
    canSend: boolean;
    code: "ready" | "configuration_required" | "unverified_sender";
    message: string;
    senderAddress: string | null;
  };
  domains: {
    id: number;
    domain: string;
    senderAddress: string;          // `${fromLocalPart}@${domain}`
    fromName: string | null;
    replyTo: string | null;
    status: "pending" | "verified" | "failed" | "temporary_failure";
    verifiedAt: string | null;
    lastCheckedAt: string | null;
    problem: string | null;
    /** The CNAMEs to publish. Derived from SES's current tokens, never stored. */
    dns: { type: "CNAME"; name: string; value: string }[];
  }[];
  suppressions: {
    email: string;
    reason: "bounce" | "complaint" | "manual";
    detail: string | null;
    createdAt: string;
    /** False for complaints — the recipient's decision, not the merchant's. */
    removable: boolean;
  }[];
  platformEmail: { status: "ready" | "configuration_required"; scope: string };
  providerConfigured: boolean;      // false ⇒ nothing above can work yet
  /** The shared D44 fallback sender's SES health — a Markii incident when `ok` is false. */
  fallbackSender: { ok: boolean; domain: string | null; verifiedForSending: boolean | null;
                    dkimStatus: string | null; problem: string | null };
  /** The daily sending cap (G12). Null when it could not be read — sends are not blocked then. */
  sendingLimit: {
    tier: "trial" | "new" | "probation" | "established";
    dailyLimit: number | null;      // null ⇔ established
    sentLast24h: number;
    remaining: number | null;
    reason: string;                 // says what lifts it — show as-is
  } | null;
}
```

`customerEmail.code` distinguishes **whose problem it is**: `configuration_required` is Markii's
(AWS credentials or region — resolved 2026-08-11). `unverified_sender` means mail **is** sending,
from the storefront's Markii address (D44), and the merchant should verify their own domain —
`canSend` is true in that state. `platformEmail` is reported
separately and must never be merged into one "email: OK" — a merchant whose password reset arrived
would otherwise conclude their order confirmations work, and they do not.

### Actions (§22) — ✅ LIVE

| Action | Permission | Risk | Notes |
|---|---|---|---|
| `email.addSendingDomain` | `org.write` | medium | Registers with SES and returns the DKIM CNAMEs. Refuses rather than writing a row with no tokens — a merchant cannot act on a verification step with no records to publish. A **dry run does not contact AWS**: creating an SES identity is a durable side effect no rollback can withdraw. |
| `email.verifySendingDomain` | `org.write` | low | Re-reads status from SES. Pull, not push — nothing in this deployment schedules jobs. An unreachable AWS is *reported*, not thrown, and never downgrades a verified domain. |
| `email.removeSendingDomain` | `org.write` | **high** | Silently stops every customer email. Nothing errors; customers simply stop hearing from the store. |
| `email.suppressAddress` | `commerce.write` | low | Manual entry. Lowercased at write. |
| `email.unsuppressAddress` | `commerce.write` | medium | **Refuses for `complaint`.** That consent was withdrawn by the recipient; re-enabling it from a dashboard button would put an AWS policy violation one click away. |

### `POST /api/webhooks/ses` — ✅ LIVE (unauthenticated, signature-verified)

SES bounce and complaint events over SNS. **Not an action** (§22): there is no actor and no org on
the request, and the write it causes is a platform-safety record rather than a merchant mutation.

Verification is a real security boundary, not hygiene. An unverified endpoint here is a *remote
suppression button* — fabricated complaints would silently stop a merchant mailing their own
customers, and the damage would look exactly like a deliverability problem. So:

- The SNS signature is checked against the certificate SNS names, and **the certificate URL is
  host-validated before it is fetched** (`^sns\.[a-z0-9-]+\.amazonaws\.com$`). A signature check
  that downloads its own trust anchor from an attacker-supplied URL verifies nothing and doubles
  as SSRF. Unverified messages get `403`.
- **Only `Permanent` bounces suppress.** A `Transient` bounce is a full mailbox or a greylisting
  server; suppressing on those would permanently cut off a paying customer for a problem that
  fixes itself.
- Events are attributed to an org through `email_deliveries.providerMessageId`. An event that
  cannot be attributed is **dropped, never applied globally** — guessing wrong silences a
  merchant's mail to a customer who never complained about them.
- **A bounce or a spam report about an order is written on its timeline** (D147), as `email_failed` with `data.returned`
  (`bounced` or `complained`), for staff only. The hourly receipts job emails the merchant (§25).
- Once the signature verifies, the answer is always `200`. SNS retries a non-2xx for an hour then
  disables the subscription, and losing every future bounce because one lookup failed is far worse
  than dropping one event.

### What still needs AWS, not code

1. ✅ `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_REGION` — done (`us-west-2`).
2. ✅ **Sandbox escape** — granted 2026-08-11, and **it is per region**: `AWS_REGION` must name the
   region access was granted in, or sending is still sandboxed with nothing in the code able to tell.
3. ✅ A configuration set with an SNS destination pointing at `/api/webhooks/ses`
   (`SES_CONFIGURATION_SET`) — done 2026-08-15, subscription **Confirmed**. It stayed open this long
   because SNS cannot reach `localhost`; it needed the deployed host.
4. 🔴 **Per-merchant domain verification** — the last gate, and the merchant's own task. None exists
   yet, which is why no mail has been sent and the suppression loop has never run.

**Frontend:** `lib/api/email.ts` and `/dashboard/settings/email` (added 2026-08-02). The screen is
what `lib/email/`'s own copy — "Verify a sending domain in Settings → Email" — points at; before it
existed that instruction led nowhere. It renders the two streams separately, and **hides the
add-domain form entirely when `providerConfigured` is false** rather than offering one that AWS
would reject after the merchant filled it in. **`sendingLimit` (G12) is on this screen** — `reason`
as-is, counts against the rolling 24h cap; nothing is shown when the cap is `established` or could
not be read.

**Shopper auth mail is built** (`POST /api/webhooks/supabase-email`), and **dormant until the hook is
enabled in the Supabase dashboard** — see below.

### Where customers' replies go — ✅ LIVE (D106)

The Reply-To of every email to a customer is the first of: `sites.contactEmail` (`PATCH /api/sites/:idOrSlug`, migration 0079); the
`replyTo` set on the verified sending domain; and, only while the store still sends from its Markii address, the organization's
`billingEmail`. Nobody can receive at the Markii address. A verified domain with no `replyTo` gets replies at its own From address.
With a `contactEmail`, order emails name it instead of saying to reply.

### New-order email to the merchant — ✅ LIVE (D66)

`sites.newOrderEmails`, default **true**, set through `PATCH /api/sites/:idOrSlug` (migration 0066,
applied). When a checkout completes, Markii emails the store's chosen people (below) what was bought,
the total and a link to the order, with the customer as Reply-To. Sent once per order on any rail, by
`completeCheckout`; an x402 order says no real money was received. It is Markii's own mail, so it does not
count toward the store's sending cap. At most 200 a day per store. The order's timeline says whether it went
(`email_sent` / `email_failed`, `data.template: "new_order"`). A subscription's payments create no order and
send nothing.

### Who gets a store's own emails — ✅ LIVE (D168, migration 0091)

`sites.alertStaffIds`: up to 5 `staff.id`s, set through `PATCH /api/sites/:idOrSlug`. **Empty is the billing email.** They get
new orders, low stock, bank payments (D169), and order emails that never left or did not arrive. Only active members who can read
that store's orders can be chosen (`400`, `details.alertStaffIds`), because the emails carry customers' details and must not go
to an address somebody typed.

`storeRecipients(siteId)` (`lib/email/store-recipients.ts`) works out the addresses as each email is sent, so somebody
who leaves the team stops getting them, and if nobody chosen is left it is the billing email again. **Money and deadlines always go
to the billing email**: disputes, refunds, payments that do not match, membership renewals, tax and Markii's own bills.

### Bank payment emails — ✅ LIVE (D169)

To the shopper, from the store, in their language: `payment_on_its_way` and `payment_not_completed`, with a link to their cart. To
the merchant, from Markii: the same two facts, while `newOrderEmails` is on, at most 100 a day per store.

### Low stock email to the merchant — ✅ LIVE (D81)

`sites.lowStockEmailAt`, default **5**, set through `PATCH /api/sites/:idOrSlug` (0 to 10,000, migration 0074). Once an hour
(§25) Markii emails the same people one message per store naming what has fallen to that many or fewer, and
what has sold out. 0 tells only when something sells out; `null` turns it off. It is Markii's own mail, outside the store's sending cap.

**Each drop is told once.** `stock_alerts` holds the level each item was last seen at, written before the email is sent, so
a crash costs one email and never repeats it. Restocking is silent and makes the next drop news again. An item is only
recorded the first time it is seen, so a new store, or a store when this shipped, is not sent its whole catalogue.

Each variant is an item, and so is a product with none. Stock is what is on hand: a checkout in progress is not a
sale. Left out: products switched off or not counted (`trackStock: false`), and stores that are not live or are on hold.
An item that may oversell is listed as still for sale.

### Abandoned-cart recovery — ✅ LIVE (D27)

**Opt-in per storefront** (`sites.abandonedCartEmails`, default **false**). This mail leaves from the
merchant's own sending domain to their own customers and lands on their reputation, so switching it
on for every store because the feature shipped would be sending on their behalf unasked.

### How long abandoned carts are kept — ✅ LIVE (D80)

A cart works for 14 days. After that it is kept for `sites.abandonedCartDays` more days (default 30, migration
0073, applied), then the nightly job deletes it with its email, address and unpaid checkouts (§25).
Set through `PATCH /api/sites/:idOrSlug`: 7 or more, and at most `entitlements.abandonedCartMaxDays`: Starter 90, Growth
180, Scale 365, Enterprise as agreed (7 to 1,095). More answers `400` with `details.maxDays`.

**What applies is `cartDaysKept(chosen, planMax)`** (`lib/retention.ts`), worked out each night. After a move to a smaller
plan the choice is kept but the plan's limit applies, so older carts go that night. The least is 7 because that is how
long a lost card payment is looked for (D75), and it needs the checkout.

> **`GET /api/cron/trial-reminders`** (§25, `0 9 * * *`) is the third scheduled job. It mails the
> merchants whose free month ends within three days and who have no subscription that *grants* a
> plan — **not** merely those with a null `stripe_subscription_id`, because an `incomplete`
> subscription leaves that id set while granting nothing, and would silently exclude the merchant
> heading for a dark storefront who most needs telling. It claims `trial_reminder_sent_at` before
> sending, so one reminder goes out per org, ever. **It enforces nothing**: standing is derived from
> `free_trial_ends_at` on every request, so a store goes quiet at the right second whether or not
> this job ran. If the cron is broken, merchants lose a warning — never their store, and nobody is
> blocked by a job that failed to run.
>
> **Since 2026-09-14 the same job also sends the dunning sequence** (D10, §17) — day 0, 7 and 13 of a
> failing renewal, claimed in `dunning_notices` per episode and step. Reported under `dunning` in the
> response, in its own `try`, so one sweep's provider failure cannot silence the other.
>
> **Since 2026-09-15 it also carries the sign-up review digest** (G12) — the one mail on this job
> that goes to Markii's own inbox (`SIGNUP_REVIEW_TO`, else `CONTACT_TO`) rather than a merchant's.
> It groups the last 24 hours of `organizations.billing_email` by domain and mails the domains
> with `SIGNUP_REVIEW_THRESHOLD` (default 5) or more sign-ups, listing every org under each — the
> sign-up rate limit *refuses* a burst and this is what tells a person one happened. **Sent only
> when something crosses the threshold** (a daily "0 to review" gets archived unread), **never for
> the platform's own domain** (an address at `ROOT_DOMAIN` can only be Markii's own — staff, seeds,
> the test suite), and **enforces nothing**: a burst is a lead, not a verdict. Reported under
> `signupReview` — `{ windowStart, windowEnd, threshold, signups, flaggedDomains, flaggedSignups,
> domains, sent, to, reason }` — in its own `try`.

Swept hourly by `GET /api/cron/abandoned-carts` (§25). A cart qualifies when **all** of these hold,
and each clause stops a specific way this becomes spam:

| Rule | Why |
|---|---|
| site opted in | it is the merchant's domain and reputation |
| `status = 'open'` | a converted cart was bought, not abandoned |
| has an email | the shopper's only act of consent |
| `abandoned_mail_sent_at IS NULL` | **one per cart, ever** |
| quiet ≥ 1h | mailing someone still on the page makes a store look broken |
| quiet < 24h | and it stops the **first run** mailing every historic cart at once |
| not expired | the link *is* the cart; one that restores nothing is worse than no mail |
| at least one line | "you left something behind" listing nothing is absurd |
| no order at this store in the last day | they bought, from another cart (D102). By account or email address, as are the next two |
| has not joined since | a renewing membership is paid for without closing its cart |
| no other cart in use, or reminded about, in the last hour / day | one person, one reminder, about the cart they used last |
| no payment that may still go through | asked of Stripe for a cart that reached card checkout; no answer counts as "may" |
| the address has not stopped this store's reminders | they asked (D150, below) |

**Store by store, 25 carts at a time, in random order** (D102), going round until every cart is done or 200 seconds are up,
which is reported as `unfinished` and in the daily failure email. A cart passed over is not claimed, and never keeps another
store's from being reached. A store that is paused or on hold is skipped whole.

**The cart is claimed before the send, not after** — conditionally (`is null`), so two overlapping
runs cannot both take it, and a crash mid-send costs one missed reminder rather than an hourly
repeat. A refusal (usually suppression) is counted as failed and **not** un-claimed: retrying a
bounced address next hour is exactly the wrong response to it.

**A shopper can stop them** (D150, 2026-12-27; migration 0085, applied). Every reminder has a link to
`/cart-reminders/{token}` and the `List-Unsubscribe` headers that make mail apps show their own unsubscribe button. The token is the
store and the address, sealed, so neither can be read from it and nobody can make one for somebody else.

| Method | Path (store host) | |
|---|---|---|
| `GET` | `/cart-reminders/{token}` | The page, in the shopper's language: one button, or that reminders have stopped. Changes nothing (D133) |
| `POST` | `/api/cart-reminders/{token}` | Stops them. `303` back to the page; `200 { ok: true }` to a mail app's `List-Unsubscribe=One-Click`. `404` to a mail app when the link is not this store's |
| `GET` | `/api/cart-reminders/{token}` | `303` to the page. Changes nothing |

It covers that store and that address only (`cart_reminder_opt_outs`), lasts for good, and never touches order mail. It works while the
store is paused or on hold. With no `SUPABASE_SERVICE_ROLE_KEY` no link can be made, so no reminder is sent.

The email links to `{storefrontUrl}/cart?recover={token}`. The cart island adopts the token and then
**strips the parameter from the URL** — it is a bearer credential for the cart, so it should not sit
in browser history or leak through a `Referer` header.

The copy carries its own provenance ("you are receiving this because you left items in your cart")
and **invents no urgency** — carts live 14 days, so scarcity or a countdown would be false. Tested
as such: `lib/email/templates/cart.test.ts` asserts the absence of `expir`, `hurry`, `last chance`.

⛔ **Broadcast/campaign sending is deferred — D43.** Not unbuilt, *deferred*: no broadcast, lists,
segmentation, or campaign analytics, and no schema anticipating them. The blocker is reputation
isolation — SES suspends on account-wide rates, so one merchant's stale list would take down every
merchant's order confirmations.

### Shopper auth mail — `POST /api/webhooks/supabase-email` (§24)

Supabase's Send Email Hook. **Enabling it replaces Supabase's mailer for the entire project**, both
identity domains — so this route handles staff mail too, and a bug here removes auth email rather
than degrading it. The route is the one place the two streams are chosen:

| `user_kind` | Stream | From |
|---|---|---|
| `staff` (and unmarked) | Resend | `markii.shop` |
| `customer` | **SES** | the merchant's **own verified domain** |

**Unmarked users route to staff**, matching `userKindOf`. That is the safe direction: a staff message
misrouted to a merchant domain would leak an auth token across a tenancy boundary, while a shopper
misrouted to Markii's stream is merely unbranded.

Shoppers carry **`site_id` in `app_metadata`**, stamped in the same service-role write as `user_kind`
at sign-up. Nothing else can answer "whose customer is this?" — `redirect_to` varies by flow and is
partly caller-supplied, and `customers` is keyed by `siteId`, so one address may legitimately exist
on several stores.

**A merchant without a verified domain does not block anything (D44).** *All* merchant mail falls
back to the storefront's own address — `accounts@{slug}.{ROOT_DOMAIN}` — still through SES, still
carrying the store's name. Receipts, shipping and refund notices, digital delivery, account mail.

**This amended G1**, which used to refuse everything but account mail. The reason is not competitor
parity — `docs/COMPETITORS.md` records nothing about competitors' transactional email — but that a
store which takes an order and sends **nothing** is broken. The buyer has paid and heard silence,
and for a digital product the missing email *is* the product: the download link never arrives.

What G1 still forbids is unchanged: **never bare `markii.shop`, never Resend for merchant mail.**
`sendMerchantMail` resolves the storefront from `siteId`, or from the order when only `orderId` is
given — which is why the transactional callers needed no signature change.

**What the fallback is not: reputation isolation.** SES covers subdomains under the parent domain
identity, so mail from `{slug}.markii.shop` still DKIM-signs as `markii.shop`, and SES bounce and
complaint rates are account-wide regardless of sending domain. It buys a recognisable sender and an
unblocked signup — nothing more.

**Its prerequisite is met** (checked 2026-08-15): `markii.shop` is verified for sending with Easy
DKIM `SUCCESS`, so subdomain mail signs `d=markii.shop` and passes DMARC on **DKIM** alignment. SPF
does not align — SES's default MAIL FROM is `amazonses.com` — which is fine, since DMARC needs only
one. Setting a custom MAIL FROM would align both, and is not required.

`ses:GetEmailIdentity` is permitted to the deployment's IAM key (`refreshIdentity` needs it), so
identity and DKIM status are verifiable by API rather than by console — worth using if an email
health surface is ever built.

Requires `SEND_EMAIL_HOOK_SECRET`; unset, the route refuses with `503` rather than sending
unverified mail — an unauthenticated caller could otherwise make Markii send an attacker-chosen link
from a merchant's domain. Signature is Standard Webhooks (`webhook-id`, `webhook-timestamp`,
`webhook-signature`), with a 5-minute replay window and multiple accepted signatures so a secret can
be rolled without dropping events.

---

## 25. Scheduled work — the billing sweep ✅ LIVE

**The job runner. Nothing in this codebase ran on a schedule before it**, and every billing surface
said so. The consequence was concrete rather than theoretical: a merchant could cross their GMV
threshold by any margin and never be charged, because the only route to `closePeriod` or
`billing.invoiceAssessments` was a human invoking them by hand on the right day. The threshold fee
is the product's pricing differentiator, so an unscheduled billing step made it a pricing *page*
rather than a pricing *model*.

| Method | Path | Status |
|---|---|---|
| `GET` | `/api/cron/billing` | ✅ Close every finished period, then bill what it measured |

| Query | Effect |
|---|---|
| `?dryRun=1` | Report what would happen and write nothing |
| `?period=YYYY-MM-DD` | Close the period *containing* that date — the catch-up path for a run that was missed. Still refuses anything unfinished |
| `?orgId=…` | Restrict the whole run to one merchant. For retrying a single org after a failure without re-walking everyone else — and what lets the integration suite exercise this against a shared database. The response echoes `scopedToOrgId`, because `orgsConsidered: 1` from a scoped run and from a full run that found one merchant are very different facts |

**Schedule:** `0 3 1 * *` (`vercel.json`) — 03:00 UTC on the 1st. On the 1st because a period may
only be closed once it can no longer receive sales; at 03:00 rather than 00:00 to give in-flight
webhooks a few hours to land, since a record arriving after close becomes a §4.4 credit on the next
period rather than a correction to this one.

### Two steps, in order, never merged

1. **Close** — `billing.closePeriod` per org with production usage in the window. Freezes
   `fee_assessments`. Measures only; bills nothing.
2. **Bill** — `billing.invoiceAssessments` per org holding *any* unbilled assessment, not just this
   period's. An assessment that could not be billed last month (no subscription yet, Stripe down)
   is still owed, and every refusal reason is re-checked on each attempt.

Separating them is what lets billing fail without corrupting the measurement. The assessment is
already durable, `invoiced` stays `false`, and the next sweep picks it up.

### The daily connection check (D158, 2026-12-28)

`GET /api/cron/connections`, `0 7 * * *`. Migration 0087, applied (`connection_checks`). It answers
`{ storeDomains, emailDomains, told, problems }`, and `problems` reach Markii in the daily problem email.

| Checked | How | Who is told |
|---|---|---|
| What Stripe sends | The live webhook endpoints, against `lib/payments/webhook-events.ts`. Skipped with a test key | Markii, daily |
| That bounces are reported | One email a day to Amazon's always-bounces address. The next day asks whether its bounce reached `/api/webhooks/ses`. Needs `SES_CONFIGURATION_SET` | Markii, daily |
| A store's own domain | `https://{domain}/.well-known/markii-store` must answer with the store's slug in `x-markii-store`, which `proxy.ts` sends for any store host | The merchant if the DNS leads elsewhere, else Markii |
| A sending domain | Amazon SES is asked again (`refreshIdentity`), so its status is current | The merchant |

A domain counts as broken after two daily checks in a row, and the merchant is emailed once until it has worked again. Being turned away
(`401`, `403`, `429`, `503`) or unreadable DNS proves nothing and counts as neither. Nothing is disconnected.

### Authentication — read this before touching the route

`CRON_SECRET`, sent as `Authorization: Bearer …`. It is **not an ordinary API credential**: the
endpoint mints a `system` actor, and a system actor is granted every permission by `authorize()` and
has its MFA step-up waived by `assertStepUp()`. Both bypasses were originally justified by system
actors being "never reachable over HTTP" — this endpoint makes that false, and `CRON_SECRET` is what
replaces the guarantee.

`lib/cron/auth.ts` is the **only** code permitted to mint a system actor from a request. It refuses
when the secret is unset (503, never open), refuses a secret under 32 characters, and compares in
constant time. Adding a second minting path means re-arguing both bypasses — see D41.

### Responses

**200 even when individual orgs failed.** A non-2xx makes Vercel retry the whole sweep and re-attempt
every org that already succeeded; both steps are idempotent so that would not double bill, but it
would bury the real failure. `orgsFailed > 0` in the body is the alerting signal.

`chargedByCurrency` is a map, never a single total — billing currency is merchant-set, and one number
across the run would add JPY yen to USD cents (D31).

**A fee that could not be billed is in `invoiced.skipped[]`** as `{ id, reason, owed: { orgName, feeMinor, currency, periodStart } | null }`,
and in the daily failure email (D152, 2026-12-27): the merchant has no subscription left to bill it on, or Stripe refused it. It is
tried and reported again each month while it is owed.

```jsonc
{
  "ok": true,
  "periodStart": "2026-07-01T00:00:00.000Z",
  "periodEnd": "2026-08-01T00:00:00.000Z",
  "dryRun": false,
  "orgsConsidered": 12, "orgsClosed": 11, "orgsBilled": 3, "orgsFailed": 1,
  "chargedByCurrency": { "USD": 41800 },
  "outcomes": [ /* per-org close + invoice detail, including skip reasons */ ],
  "durationMs": 4120
}
```

**Dry run caveat, stated in the response rather than left to be found:** a dry run rolls back the
close, so the billing step sees only assessments that *already* existed — not ones the same run would
have created.

**Tested end to end** — `tests/integration/cron-billing.test.ts`, 14 tests. Every run there is
scoped with `?orgId=`, since an unscoped sweep would close periods for every org in the database.
The assertion the design rests on is that a `system` actor clears `assertStepUp` **over a real HTTP
request**: the sweep invokes `billing.invoiceAssessments`, which is `requiresStepUp`, so if that
waiver did not hold every run would 403 and nobody would ever be billed.

**Frontend:** none, and none planned. This is operator surface; no `*_API_LIVE` constant and no
`lib/api/*` service, because no screen calls it. The new **`billing.closePeriod` action** is
registry-visible and invocable at `POST /api/actions/billing.closePeriod` like any other.

---

## 26. Platform operations — org suspension ✅ LIVE (2026-09-15, G12)

What a person at Markii can do to a merchant's org, which until now was nothing short of a SQL
client. Built to give the sign-up review digest (§25) an action behind it.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/admin/overview` | `{ orgs, suspended, signups24h, flaggedDomains, threshold, recentSuspensions: [{ id, slug, name, suspendedAt, suspendedReason }] }` — the admin home's numbers, each derived on the request |
| `GET` | `/api/admin/orgs?q=&suspended=true\|false&page=&limit=` | Every org, newest first: `{ items: [{ id, slug, name, billingEmail, createdAt, planId, standing, suspendedAt, storeCount }], total, page, limit }`. `q` is an `ILIKE` over name, slug and sign-up email |
| `GET` | `/api/admin/signups?days=1..30` | The sign-up review as a page: `{ since, until, days, threshold, total, bursts: [{ domain, count, orgs[] }], recent[] }` — the digest's grouping (§25), platform domain excluded, plus every sign-up in the window |
| `GET` | `/api/admin/orgs/:idOrSlug` | The org as an operator sees it: `{ id, slug, name, billingEmail, createdAt, planId, standing, suspension: { since, reason, by } \| null, stores[] }`. By id or slug — the digest names slugs, the audit log names ids |
| `POST` | `/api/admin/orgs/:idOrSlug/suspend` | `{ reason }` (3–1000 chars, required) → `ActionOutcome` of **`platform.suspendOrg`**. `?dryRun=1` for the diff without the write. `409` if already suspended |
| `DELETE` | `/api/admin/orgs/:idOrSlug/suspend` | `ActionOutcome` of **`platform.unsuspendOrg`**. `409` if not suspended |
| `PUT` | `/api/admin/orgs/:idOrSlug/enterprise` | `{ terms: { monthlyPriceMinor, gmvThresholdMinor, overageRateBps: { physical, digital }, storeLimit, media: { storageGb, monthlyEgressGb }, abandonedCartMaxDays } \| null, note }` (note 10–1000 chars, readable by the merchant) → `ActionOutcome` of **`platform.setEnterpriseTerms`** (added 2026-12-22, D59). **Offers** the plan; nothing is charged and the plan does not move until the merchant confirms and pays. For a merchant already on Enterprise the limits apply at once and a new price starts at their next renewal. `null` withdraws the offer, `409` while they are on the plan. The org view carries `enterpriseTerms` |
| `PUT` | `/api/admin/orgs/:idOrSlug/plan` | `{ planId: "starter" \| "growth" \| "scale" \| "enterprise" \| null, note? }` → `ActionOutcome` of **`platform.setPlan`**: `{ planId, given, paidPlanEndsAt, storesOffline }` (added 2026-12-31, D178; migration 0092, applied). Any plan at no charge, on any account, the operator's own included; `null` stops it. Starts at once, unlike `/enterprise`. `409` if it is already so, or the account is closed. `?dryRun=1` |
| `POST` | `/api/admin/orgs/:idOrSlug/staff/:userId/reset-mfa` | `{ verification }` (10–1000 chars, required) → `ActionOutcome` of **`platform.resetMfa`**: `{ userId, email, factorsRemoved, sessionsEnded, noticeTo }`. `?dryRun=1` → `factorsToRemove`. `404` if the user is not a member of that org; `403` for an operator's own account (added 2026-09-25) |

**Who is an operator.** A **signed-in staff session** (so MFA and step-up apply — both actions are
`high` and `requiresStepUp`) whose email is on **`PLATFORM_OPERATOR_EMAILS`**: exact addresses or
`@domain` entries, comma-separated. Not a secret, because a secret cannot say *who* suspended a
store and the audit row must; not an API token, because tokens are org-scoped and MFA-exempt.
**Unset, nobody is an operator** — `503 CONFIGURATION_REQUIRED`, the same answer as a missing
`CRON_SECRET` (D41). A merchant who is not on the list gets `403 FORBIDDEN` with their session
intact; not a 404, since the route's existence is public in this repository.

**It is the registry, not a side door.** Both mutations are actions held behind
`platform.operate`, a permission **no staff role can hold** — it lives in `PLATFORM_PERMISSIONS`,
kept out of the array `owner` and `administrator` resolve to, so no token of any role lists or can
call them (a unit test pins this on the MCP toolset). The actor is a new kind, **`operator`**,
whose `orgId` is the *target* org: that is what scopes the write and what makes it land in the
**merchant's own audit log** as *"Markii operator"*, with the reason as the action's input. The
`operator` branch of the resolver grants `platform.*` and **nothing else**, so an operator cannot
edit a catalog through this door. `platform.*` is exempt from the standing gate in `invokeAction`
for the mirror-image reason `billing.*` is — otherwise unsuspending a suspended org would refuse
itself. Falsified: removing the exemption fails the reinstatement test with the gate's own 403.

**A plan at no charge (D178).** `organizations.plan_given_at` says `plan_id` is Markii's to move. While it is set the
account's standing is `subscribed`, Stripe's events do not change the plan, the sales fee is 0 and settled on each sale, no trial
or late-payment email is sent, and `billing.changePlan`, `billing.buyAddOn` and keeping an ending plan answer `409`. A plan they
paid for is set not to renew first, or ended at once if its payment is failing. `GET /api/billing/subscription` carries
`planGivenAt` and `subscriptionState.code: "given"`; the org view carries `planGivenAt`, `paidPlan` and `freeTrialEndsAt`, and the
list `planGiven`.

**What a suspension does — derived, never swept.** `organizations.suspended_at` is a timestamp
(migration `0042`); `accountStanding` answers **`suspended` ahead of every billing state**, because
paying does not lift it. Storefront, writes and growth are all held: the store renders the same
"temporarily paused" page as a lapsed trial and **discloses nothing**, checkouts, downloads and
membership renewals halt through `siteHalted` (cause `suspended`), and every write outside
`billing.*`, `/api/org/*` and `storefront.revokeKey` (§23, a leaked key must be quick to kill) answers **`403 ACCOUNT_SUSPENDED`** — its own code: not 402 (nothing to pay), not
`FORBIDDEN` (nothing to ask an admin for). **Reads are never gated** and **the billing door stays
open** (the merchant can cancel; Markii must not keep charging a store it took offline).

**The reason is the merchant's to read.** `standing.message` on `/api/me` says "contact support";
the grounds are in their audit log as the input of `platform.suspendOrg`, readable by `org.audit`
holders. It is deliberately not a private note: write it as the thing you would say to them.
Both `suspended_reason` and `suspended_by` are also kept on the org row, since the audit view is
filterable and the row is not.

**MFA reset (2026-09-25).** For a merchant who has lost both their authenticator and their
recovery codes, which had no way back short of the Supabase dashboard. `platform.resetMfa`
deletes every factor through Supabase's **admin** MFA API (as the merchant's own recover path
does), voids their unused recovery codes, **ends every session
they hold**, and queues a notice to their **account** email (`auth.users.email`, not
`staff.email`, which a Secure Email Change does not rewrite). Their next sign-in meets the
enrolment gate and issues fresh codes. The factor deletion runs **first and inside `run`**, never
as a post-commit effect: an effect that failed would leave an audit row claiming a reset while the
old factor still worked. **`verification` is required and lands in the org's audit log** (in the
diff, which is what that view shows): this is the one action an impersonator wants support to
take, so "on what evidence" must be answerable later and readable by the merchant. **An operator
cannot reset their own factor**, or an operator's password alone would be enough to strip the
second factor protecting every store. `org.staff[]` on `GET /api/admin/orgs/:id` now lists
members with `mfaEnrolled`, counted from `auth.mfa_factors` (verified only), the same source
the sign-in gate reads.

**`GET /api/me` now carries `operator: boolean`** — the allowlist as it applies to the caller. It
decides only whether the dashboard shows the way in; every route above re-checks.

**Frontend:** built — `/admin` (`app/(admin)/`): overview, organizations (search, standing
filter), sign-ups (24h/3d/7d/30d), and the org page with suspend/reinstate **and** the Members
panel (`resetPlatformMfa`; hide the control on the operator's own row). Its shell is separate from
the merchant dashboard's and the only link into it is the operator-only "Platform admin" entry the
sidebar shows when `me.operator` is true. `lib/api/admin.ts` (`ADMIN_API_LIVE`) is the typed
service; `lib/api/server.ts` has the in-process wrappers.

---

## 27. Merchant agents — Catalog agent ✅ LIVE (beta, 2026-10-15, D47) · assistant ✅ LIVE (beta, 2026-10-17, D48) · brand agent ✅ LIVE (beta, 2026-11-02, D51)

> **Frontend:** `lib/api/agents.ts` (`AGENTS_API_LIVE = true`) covers everything except the stream;
> the chat itself is `useChat` against `agentChatEndpoint(agent)` — see `docs/FRONTEND.md`.
> Screens: both agents open from **Agents** in the dashboard header (`AgentsNavMenu`); drawers are `AgentPanel` via `AgentsHost`.

One agent per area, sharing one chat surface, one proposal flow, one audit trail and one beta cap.
**Catalog is the first.** It reads the catalog and **proposes** edits and new items; it applies nothing.
**The assistant** (`assistant`, D48) is the general-purpose one — see "The assistant" below.

| Method | Route | Notes |
|---|---|---|
| `GET` | `/api/agents` | Directory (`id`, `name`, `description`, `beta`, **`href`** — the page an agent lives on, `null` for the dashboard-wide assistant), `configured` (Markii's deployment can call a model), and the org's `allowance`. Two facts, never merged. Since 2026-12-26 (D119) also `models` (`id`, `name`, `about`, `usage`) and `defaultModel` |
| `POST` | `/api/agents/:agent/chat` | One turn. Body `{ sessionId?, model?, message }`; `model` is `"haiku"`, `"sonnet"` (when absent) or `"opus"`, anything else `400`, and may change at any message — the **new** message only, `role: "user"`, text parts, and pictures and documents for `catalog` and `brand` ("Pictures" and "Documents" below). Streams an AI SDK UI message stream; a new session's id is in `x-agent-session-id`. `catalog.read` |
| `POST` | `/api/agents/documents` | D176. `{ name, sizeBytes }` → `201 { id, uploadUrl, method, headers }`: the browser `PUT`s the file there. `400` with `details.reason: "document_kind"` for a kind that cannot be read, its message saying what to save it as. `catalog.write` or `cms.write` |
| `POST` | `/api/agents/documents/:id` | D176. `{ name }` → reads what arrived: `{ url, mediaType, name, label, size, hasText }`. `400` `document_unreadable` when it is locked, damaged or empty, `409` `not_uploaded` when it has not arrived. Safe to repeat. Same permission |
| `GET` | `/api/agents/sessions` | The caller's own sessions, newest first. `?agent=catalog` narrows to one agent (unknown → `404`) — a panel should pass it, since a session only continues with the agent that started it (`409` otherwise) |
| `GET` | `/api/agents/sessions/:id` | `messages` (`UIMessage[]`) and `proposals`. Another person's session is `404` |
| `POST` | `/api/agents/proposals/:id/approve` | Re-runs the dry run as the approver; `409` with `details.status: "stale"` if the store changed; otherwise invokes **as the approver**. Returns `{ proposal, invocation: { id, undoable, diff } }` |
| `POST` | `/api/agents/proposals/:id/reject` | Pending → rejected. Writes nothing |

**Cookie sessions only.** An API token gets `401` on every route here — an MCP client brings its own
model (`docs/MCP.md`) and needs none of this.

**Refusals before the stream opens**, as ordinary JSON errors: `503 CONFIGURATION_REQUIRED` (no
`ANTHROPIC_API_KEY`), the standing codes (`TRIAL_ENDED`, `PAYMENT_PAST_DUE`,
`ACCOUNT_SUSPENDED`), `409 QUOTA_EXCEEDED` with `details.quota: "agent_tokens"` once the month's
allowance is spent, and `429 RATE_LIMITED` (60 turns per person per hour).

### How a proposal works

```
chat turn → propose_<action> tool → invokeAction(dryRun: true, actor: agent)
          → agent_proposals row (input + the dry run's diff) → card in the chat
merchant approves → dry run again as the merchant → same diff? → invokeAction as the merchant
                                                  → different? → 409 stale, nothing applied
```

**A new item can be proposed** (D172, 2026-12-30). A dry run uses up the id it drew, so the approval's own
run gets another one, and until this a proposed create was always refused as `stale`. A diff entry for a row
the action made now says **`isNew: true`** (§22), and the comparison leaves out its id, the address numbered
from its name, and the moment something was published. Everything else must still match. **An action that
creates a row and may be proposed has to set `isNew`**, or every approval of it is refused.

- **The propose tools are generated from the registry** (`lib/ops-agents/propose-tools.ts`): each
  tool's input is the action's zod schema and its description the action's own. The Catalog agent's
  allowlist — its whole write surface — is `catalog.createProduct`, `setProductOptions`, `createCategory`,
  `createCollection`, `updateProduct`, `updateVariant`, `updateCollection`, `setCollectionProducts` and
  `inventory.adjust` (`lib/ops-agents/catalog/allowlist.ts`). A unit test holds it to catalog-only,
  `catalog.write`, no step-up, and names the ones that cannot be undone. The brand agent's is below.
- **An agent can only add a picture that is the store's own**, in a product, a category, a post or a page.
- **An agent cannot execute, at any tier** — `invokeAction` refuses a non-dry-run `agent` actor with
  `HUMAN_APPROVAL_REQUIRED` (§22 rule 3). So the guarantee is the registry's, not one argument in
  one file.
- **The approving person is the actor.** Their permission, their step-up, their name on the audit
  row; the agent appears nowhere in `action_invocations`. Undo is the ordinary
  `POST /api/actions/{actionId}/undo` with `{ invocationId }`.
- **At most 20 proposals per turn**; a proposal that would change nothing is not created and the
  model is told so.

```ts
interface AgentProposal {
  id: string; sessionId: string; agent: "catalog" | "brand";
  actionId: string; input: unknown;
  riskTier: "read" | "low" | "medium" | "high";
  summary: string; rationale: string | null;        // the model's words — label them so
  diff: { entity: string; entityId: string; path: string; before: unknown; after: unknown; isNew?: true }[];
  affectedCount: number;
  undoable: boolean;                                // whether this action can be undone at all
  created: { entity: string; id: string }[];        // once applied: what it made, by its real id
  currency: string;                                 // what the amounts in `input` and `diff` are in
  products: { id: number; name: string }[];         // names for the product ids in `input`
  status: "pending" | "approving" | "executed" | "rejected" | "failed" | "stale";
  invocationId: string | null; error: string | null;
  undoneByInvocationId: string | null;              // the undo's own invocation, once undone
  decidedAt: string | null; createdAt: string;
}
```

`undoneByInvocationId` is read through a join to the approving invocation, not stored on the
proposal, so an undo from anywhere — the card or the audit log — shows. It is populated on
`GET /api/agents/sessions/:id`; the approve and reject responses always carry `null`, since nothing
can have undone a change that was just made. **Show `input` for a new item, not `diff`**: the ids in a pending
proposal's diff belong to rows that were never kept.

**The agent is told what became of its cards** at the start of each message (`proposalOutcomes`): approved, with
the new item's number, undone, refused with the reason, rejected, or still waiting. It cannot use a new item before then.

`MFA_REQUIRED`, `TRIAL_ENDED`, `PAYMENT_PAST_DUE`, `ACCOUNT_CLOSED`, `AGENT_EDITING` and `RATE_LIMITED` at approval leave the proposal
`pending` — the merchant can fix those and approve again. Any other refusal marks it `failed` with
the error verbatim.

### Reads, the transcript, and the cap

- **Reads use the asker's reach** — org *and* `staff.storeIds` (`lib/ops-agents/catalog/reads.ts`,
  `siteScopeForStaff`) — and return compact shapes, because every field the model reads is paid for
  on every turn it stays in context. Readiness issues come from the rule engine (§9), never the
  model.
- **The transcript is server-side** (`agent_sessions.messages`), re-validated against the agent's
  current tools every turn. The client sends only its new message, so it cannot hand the model an
  invented history.
- **Beta allowance, per org per UTC month, in Sonnet tokens: Starter 1 million, Growth 3 million, Scale 10 million**
  (`entitlements.aiSonnetTokensPerMonth`; the free month is on Starter, Enterprise gets Scale's), summed
  from `agent_usage`, one row per turn. A turn in progress finishes; the next is refused. 12 model
  steps and 8,000 output tokens per step per turn (thinking counts toward that).
- **The person picks the model, for every agent** (D119): Haiku 5.5, Sonnet 5.6 or Opus 5.6, called at
  Anthropic directly with Markii's `ANTHROPIC_API_KEY`. **Each token counts by its model's price against
  Sonnet's** (`allowanceRate` in `lib/ops-agents/config.ts`): Haiku 0.05, Opus 2. So Starter's month is
  20 million Haiku tokens, 1 million Sonnet or 500,000 Opus, and `allowance.usedTokens` is weighted: show it as a share.
- **The amounts are published**: the pricing page, Billing, `GET /api/billing/plans` (`aiTokensPerMonth`) and the
  assistant's `get_plans` all read `lib/plans.ts`, as the limit itself does. There is no setting for them.
- The model used is kept on the user message (`metadata.model`), so a reopened chat goes on with it.
  Earlier replies' thinking is never sent back (`withoutThinking`): it is tied to instructions that change each turn.

**Tested end to end** by `tests/integration/agents.test.ts` against a scripted model
(`MARKII_AGENT_MOCK_MODEL=1`, refused unless `ROOT_DOMAIN` is localhost and `VERCEL` is unset):
proposing writes nothing, approval writes as the person, a second approval is refused, undo
restores, a stale proposal applies nothing, rejection writes nothing, a no-op creates no proposal,
another merchant gets `404`, and the cap refuses.

### The assistant — D48

`POST /api/agents/assistant/chat`, same body, stream, refusals, cap and rate limit as the Catalog
agent — they share the org's allowance and the same choice of model. Open to every role (`catalog.read`, which `READ_ONLY` holds).

**Read-only, enforced by construction.** Its propose tools are generated from
`ASSISTANT_PROPOSABLE_ACTIONS` (`lib/ops-agents/assistant/allowlist.ts`), which is **empty**, and a
unit test holds it there; the integration suite confirms a call to another agent's
`propose_catalog_updateProduct` reaches nothing. Its transcripts therefore never carry proposals.

| Tool | What it reads |
|---|---|
| `setup_status` | The §28 checklist — the same function as `GET /api/setup` |
| `store_health` | Readiness score, component scores and the top open findings (§9); a store-limited person must name a store |
| `read_help` | One of the curated help topics in `lib/ops-agents/assistant/help.ts` |
| `get_plans` | `planCatalog()`, formatted — **the only source of prices it may quote** |
| `list_stores` | The asker's stores |

**What it says is held to the docs, not to the model's general knowledge.** Product answers come
from `help.ts`, every sentence of which is taken from this repo's decisions; a unit test keeps
prices out of it (they come from `lib/plans.ts` through `get_plans`) and checks every link names a
real dashboard page. It is told never to quote other platforms' pricing, never to invent a path,
and to say it is not sure when the topics do not cover a question. **When a product fact changes,
`help.ts` changes in the same commit** — it is a contract with merchants, like `lib/plans.ts`.

**Why it proposes nothing.** Creating things is the work of the agents beside what they create: it sends
people to the brand agent to build a store, and to the Catalog agent for products (D173).

### The brand agent — D51 (M3, 2026-11-02)

`brand` — redesigns one storefront with the merchant, **in the site editor's Agent tab**, beside the
live preview (`/dashboard/websites/{slug}/design`). Directory entry `surface: "editor"` (the others are
`"drawer"`), so the Agents menu navigates to `href` instead of opening a drawer.

**It edits the draft for real** (owner, 2026-10-31) — no cards for the design. Its write tools are generated
from the registry like propose tools but execute (`lib/ops-agents/draft-tools.ts`), and only for
actions flagged `agentExecution: "draft"` (`lib/ops-agents/brand/allowlist.ts`, pinned by a unit test
to exactly that set). Nothing a shopper sees: `builder.publish`, `discardDraft`, `restoreVersion`,
`deletePage` are absent, and `invokeAction` refuses them from an agent anyway. Tool names are the
MCP names (`builder_setProps`). **`siteId` is removed from every tool's schema and supplied from the
turn**, so a turn about one store cannot edit another. Results are `{ status: "applied",
invocationId, result, changes }`, or `refused` / `stopped` / `limit_reached` (60 edits per turn).

**It proposes what is not part of the draft** (D172, 2026-12-30), on the same cards as the Catalog agent:
everything on that agent's list, plus `blog.createPost`, `blog.updatePost`, `forms.createForm`,
`shipping.createZone`, `shipping.createRate`, `builder.publish` and `sites.publish` (`BRAND_PROPOSABLE_ACTIONS`). `siteId` is
supplied from the turn here too, and an id of another store's product, collection, zone or post is `404`.
Its reads for this are `store_content`, `get_post`, `list_locations` and the Catalog agent's own.

**It takes a new store from nothing to ready to open in one conversation** (D173, 2026-12-30). While the store
has never opened, its instructions carry the order to work in (learn, design, products, pages, delivery,
check, payments, publish, open) and what §28 says is left, read at the start of each message. `setup_status` and `read_help`
answer the rest. It works the same way on a store that is already open.

**The merchant has the final say on publishing** (D174, 2026-12-30). The agent proposes `builder.publish` and
`sites.publish` as cards, and the approval is what does it, as that person. `builder.publish` records the draft's
revision in its diff, so a card is `stale` once the draft changes. Approving `sites.publish` also answers
`opened: { url, problem }` (`null` for every other action): `problem` says why the address does not answer yet.
`AGENT_EDITING` leaves a proposal `pending`. **It does not touch tax**: it reminds the merchant when what they are
doing makes it matter and links to the settings. **It cannot connect a payment account**, and links to that page.
`/dashboard/websites/new/agent` starts one: a name and a description create a draft store, and the description
is sent as the first message in its editor.

**Request body adds `context`** — `{ siteId, pageId?, selectedNodeId?, breakpoint?, path? }`, where
the merchant is in the editor. `siteId` is **required** for `brand` (`400` without); a site outside the
caller's reach is `404`. A session is bound to its site (`agent_sessions.site_id`); continuing it on
another is `409`. `GET /api/agents/sessions?agent=brand&siteId=` lists one site's conversations; both
session routes now return `siteId`.

**Only for roles with `cms.write`** — `403 FORBIDDEN` otherwise, checked before the turn takes the
lease (a viewer's turn would otherwise lock the editor to make edits that are all refused).

**One writer at a time.** The turn takes the site's edit lease before the model runs (`409
AGENT_EDITING`, `details.reason: "turn_in_progress"` for the same conversation still running,
`"agent_holds_lease"` for another), renews it every 15s (60s lease), and hands it back when the
stream ends. While it holds it every other writer gets `409 AGENT_EDITING`. **Stop is
`builder.stopAgent`** (`{ siteId }` → `{ stopped, sessionId }`, `cms.write`, low, not undoable) —
call it *as well as* aborting the stream, since an aborted fetch may never reach the server. It frees
the lease; the turn notices on its next renewal and aborts, and any tool call in between is refused
(`stopped`). Expiry covers a crashed function.

**The agent sees every edit made by hand** — rebuilt from the database at the start of every turn
and placed in its instructions, never carried in the transcript (`lib/ops-agents/brand/context.ts`):
the draft as it is now (theme, tokens, contrast warnings, pages, the open page's tree with node ids
and the selected block marked); every `builder.*` change by anyone but an agent since its previous
turn began, attributed ("the merchant", another staff member by name, an API token / MCP client,
undos marked); and, if that turn was stopped, when and which of its edits landed first. The window
starts at the `sentAt` the server stamps on each user message's `metadata` — no migration, and
nobody else can write while a turn holds the lease, so everything after it is news.

**What a message is about** (D175, 2026-12-30). `context` may also carry `selectedNodeIds` (up to 50, when several are
selected), `property` (the inspector property it was asked from, up to 80 characters) and `about` (the selection in the
editor's words, up to 120). The agent is told the message is about the selected blocks, and to change only that property when
there is one. `about` is never shown to the model: with `property` it is kept in the user message's `metadata`, so a reopened
chat can still say what each message was about.

**Audit.** An agent's `action_invocations` row has `actor_type: "agent"` and `actor_id` = the person
it acted for (all agents, as of this change — they had been `agent:{kind}`, which the audit view
could not name). Undo is the ordinary `POST /api/actions/:id/undo`; the editor puts the agent's edits
on its own undo stack.

**It looks at what it made** (D170, 2026-12-30). `view_page` photographs any page of the draft, or one
block, on a computer (1280 px) or a phone (390 px); a tall page comes in parts. The browser opens the
draft with a key of its own that lasts 15 minutes, runs no scripts, and has every request made for it by
Markii's server, which refuses private addresses. The cart and account pages have no preview.

**Pictures** (D171, 2026-12-30). A message to `brand` or `catalog` may carry up to **6** `file` parts beside its text,
or instead of it: `{ type: "file", mediaType, url, filename? }`, PNG, JPG or WebP, uploaded first through
§4. An address outside the organization's own uploads is `400` with `details.reason: "outside_picture"`;
the assistant answers `400` to any file. The model sees them with that message only, and afterwards
has their addresses. `list_pictures` shows what the store uses and the uploads it does not (those only
to someone who can see every store), and `look_at_picture` opens one. **An agent's edit that adds a
picture from anywhere else is refused** the same way; a person may still link to one. It cannot make or
edit pictures.

The three tools of its own answer `{ status: "shown" }`, or `refused` / `unavailable` / `limit_reached` with a
`message`: **the picture and the addresses are never in the stream or the saved conversation**.
`unavailable` means this deployment has no browser (`BROWSER_PATH` in `.env.example`).

**Documents** (D176, 2026-12-30). A message to `brand` or `catalog` may also carry up to **4** documents of 20 MB each: PDF,
DOCX, XLSX, PPTX, RTF, CSV, TSV, TXT or MD. Upload and read each through the two routes above, then send
`{ type: "file", mediaType, url, filename? }` with the `url` and `mediaType` they answered. That `url` (`markii-document:…`)
is a name, not an address. A document opens only for the person who added it and is deleted 30 days later, after which the agent
says to attach it again. The text is kept, and the file itself only when there is something in it to look at: a PDF, or one with pictures.

The model gets the start of the text with that message (24,000 characters, shared between them) and only the name afterwards.
`read_document` gives the rest in parts, 8 a turn, and `see_document_pages` shows the pages of a PDF, 4 at a time and 12 a turn.
Both answer `{ status }` like the looking tools: **what a document says is never in the stream or the saved conversation**, except
where the agent repeats it. A workbook's hidden sheets are named and not read, and a PDF is read up to page 300.

**Pictures in documents** (D177, 2026-12-31). In the text of a Word, PowerPoint or Excel file, `[picture 3]` marks where its third
picture is; in a sheet, that is the row the picture's middle lies on. `size` counts them ("3 sheets, 14 pictures").
`see_document_pictures` shows up to 12 together, or one larger, 8 times a turn. `use_document_pictures` copies them to the store's own
pictures (60 a turn) and tells the model, and nobody else, their addresses: a copy is public once made, so the agent copies only what it is
about to use. Each copy is written anew, without the part that was cropped away in Office or the camera's own notes such as the
place. Not found: charts, drawn shapes, pictures only linked to, those in a slide's layout, and any in a PDF, whose pages are looked at instead.

**Limits:** 30 steps and 16,000 output tokens per step (the others: 12 / 8,000); 12 looks a turn, over
those three tools together; same allowance, choice of model and turn rate limit.

---

## 28. Setup checklist ✅ LIVE (2026-10-17, D48)

> **Frontend:** `lib/api/setup.ts` (`SETUP_API_LIVE = true`); server components use
> `getSetupStatus` from `lib/api/server`. Screen: Overview (`SetupChecklistCard`).

`GET /api/setup` — `org.read`, every role. **Derived per request from the live store; nothing is
stored and nothing can be marked done.** Built on readiness's own `StoreFacts`
(`loadFacts` in `lib/readiness/compute.ts`, now exported; `computeReadiness` accepts the preloaded
facts so one request loads the catalog once), so the checklist and the Health page cannot disagree.
Database reads only — no Stripe or DNS call. Scoped to the asker's `staff.storeIds`.

```ts
interface SetupChecklist {
  firstRun: boolean;               // no store has ever been live or paused
  account: SetupStep[];            // create_store, choose_plan
  stores: { siteId: number; name: string; status: "draft" | "live" | "paused";
            steps: SetupStep[]; requiredRemaining: number; readyToLaunch: boolean }[];
  next: { siteId: number | null; step: SetupStep } | null;
  complete: boolean;
}
interface SetupStep {
  id: "create_store" | "add_products" | "payments" | "shipping" | "tax" | "go_live"
    | "polish_catalog" | "customer_email" | "custom_domain" | "choose_plan";
  title: string; status: "done" | "todo" | "not_needed"; required: boolean;
  detail: string; href: string; permission: string; canAct: boolean;
  agent: "brand" | "catalog" | "assistant" | null;  // "brand" for create_store (D173)
}
```

| Step | Required | Done when |
|---|---|---|
| `add_products` | ✓ | An enabled product exists |
| `payments` | ✓ | Purchases on, and x402 with a wallet (store or org) **or** card with a connected Stripe account whose `chargesEnabled` is true — names Stripe's `requirementsDue` otherwise |
| `shipping` | ✓ | `not_needed` unless something ships; then ≥1 zone and no zone without an enabled rate |
| `tax` | ✓ | A `tax_settings` row exists — a decision was made, **including "none"** — and it can calculate (manual has rates; Stripe Tax has a connected account) |
| `go_live` | ✓ | `status = live`; the detail names the unfinished prerequisites |
| `polish_catalog` | | No product with an open/assigned critical or warning readiness finding. `agent: "catalog"` |
| `customer_email` | | A verified sending domain; `not_needed` when SES is not configured (Markii's problem) |
| `custom_domain` | | `domainStatus = verified` |
| `choose_plan` | | Standing `subscribed`/`ungated`. Title changes for `past_due` ("Update your payment method") and `suspended` ("Contact Markii support") |

`next` puts a held account (expired, past due, suspended) first, then `create_store`, then each
store's first required step (drafts before live stores), then `choose_plan`, then recommendations.
`readyToLaunch` ignores optional steps. Pure rules in `lib/setup/checklist.ts`, unit-tested; the
integration suite checks it moves when the store does.

---

## 29. Theme marketplace ✅ LIVE (2026-11-30, D54) · migration 0055

Owner decisions (2026-11-30, on D53's open questions): **any org may list a theme, and a platform
operator approves it before buyers see it**; a theme may be **paid, to the designer's own Stripe
account**; **the designer decides the licence options and how price scales** — up to four tiers, each a
number of the buyer's stores (or all of them) at its own price; and the terms follow other platforms'
theme stores — licence by store count, customise freely, no resale, **the designer keeps ownership, and
Markii neither owns themes nor trains AI on them** (`lib/marketplace/terms.ts`, served at
`GET /api/marketplace/terms`, accepted by `version` on submit, buy and install, and recorded in the audit
row's input). Markii is never in the funds flow and takes no fee (D4): the Checkout Session is created
on the designer's connected account with no application fee, so the sale settles in the designer's
balance, the receipt is theirs and so are refunds. **Not metered** toward the designer's threshold fee
(it is not a storefront sale) — an open point for `docs/PRICING.md`. Typed client:
`lib/api/marketplace.ts`.

**What a listing sells.** Each `marketplace.submitListing` freezes the source store's **published**
design as a theme package file (§19 "Theme packages"), images inside by content hash, into the private
file store at `{orgId}/marketplace/{listingId}/v{n}.json`. **Every image must be the designer's own upload**
(`409 external_images` with `external[]`/`unreadable[]`, D53) and **head code never travels**. Versions
are immutable; review approves one, and buyers get that one (`listedVersion`) — a later edit to the
source store changes nothing until it is resubmitted and approved, and the approved version keeps
selling while a new one waits.

**Statuses.** `draft` → `pending` (submitted) → `listed` (approved) or `rejected` (note shown);
`delisted` is an operator's takedown. A rejection of a resubmission leaves an already-listed version
`listed`. `withdrawListing` takes it back to `draft` and unlists it.

**Who installs what** (`installableVersion`): your own listing, any version, any time; a free theme
(`licenceOptions: [{ stores: null, priceMinor: 0 }]`) on any store while listed; a paid theme on a store
one of the org's licences covers or has a **place** for — each install of a new store binds it to a
licence (`theme_licence_sites`, migration 0056; limited licences fill before an all-stores one), a deleted
store frees its place, a full licence answers `409 licence_full` — with the approved version, or the
version bought if the designer withdrew the listing; **nothing once delisted**, buyers included (how a
rights holder's take-down is honoured, D53). An org may hold several licences; each adds places.

**Stripe events (Connect endpoint).** `checkout.session.completed` and
`checkout.session.async_payment_succeeded` grant a paid licence when the buyer never returns to Markii —
matched on the session id **and** the designer's account, through the same `markPurchasePaid` the
buyer's return uses. `charge.refunded` for a theme's payment intent on that account **ends the licence on
a full refund** (its stores leave it); a partial refund changes nothing. **The two `checkout.session.*`
events must be added to the Connect endpoint in the Stripe dashboard**; `pnpm stripe:webhooks` reports
them missing until they are.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/marketplace/terms` | `{ version, buyerLicense, sellerTerms }` (Markdown). Public |
| `GET` | `/api/marketplace/themes` | `{ items: MarketplaceTheme[] }` — approved themes: `listingId, slug, name, summary, description, previewImages, licenceOptions, priceMinor` (lowest tier), `currency, free, designer { name }, demoUrl, version, themeId, documents, owned, yours, licences[{ purchaseId, stores, siteIds, placesLeft }], licensedSiteIds`. `listingId` is what `marketplace.buyTheme` takes. `cms.read` |
| `GET` | `/api/marketplace/themes/:slug` | One theme; also one your org bought after the designer withdrew it. `404` otherwise |
| `POST` | `/api/marketplace/themes/:slug/install` | `{ siteId, acceptTerms, discardUnpublished? }` → images stored in your org's uploads, then **`marketplace.installTheme`** writes the store's **draft** (`high`, a person; nothing goes live until published) and binds the store to a licence. `?dryRun=1`. `409 not_owned`, `409 licence_full`, `409 delisted`, `409 unpublished_changes`. `cms.write` |
| `GET` | `/api/marketplace/listings` | Your org's listings with `status`, `reviewNote`, `versions[]` and `sales` (a count — never who bought) |
| `GET` | `/api/admin/marketplace?status=` | Operator: the queue, pending first, with the designer named |
| `GET` | `/api/admin/marketplace/:id` | Operator: one listing, `demoUrl` (the designer's live store), and a five-minute `packageUrl` for the latest version's file |
| `POST` | `/api/admin/marketplace/:id/review` | Operator: `{ decision: "approve" \| "reject", note? }` → `platform.reviewListing` |
| `POST` | `/api/admin/marketplace/:id/delist` | Operator: `{ reason }` → `platform.delistListing` (`high`, step-up) |

| Action | Risk | Permission | What |
|---|---|---|---|
| `marketplace.createListing` | low | `cms.write`, org-wide | From one of the org's stores. `slug` is global (`409 slug_taken`); 50 per org. `licenceOptions`: 1–4 tiers `{ stores: 1…1000 \| null, priceMinor }` in the org's currency, each ≥ 100 minor units (≤ 1,000,000), no two for the same store count, stored smallest first; free is `[{ stores: null, priceMinor: 0 }]` (the default) and nothing else. Any price needs Stripe connected (`409 seller_not_connected`). Preview images must be the org's own uploads |
| `marketplace.updateListing` | low | `cms.write`, org-wide | Name, summary, description, previews, licence options, source store; new tiers and prices apply to new purchases only. Undoable. Refused on a delisted listing |
| `marketplace.submitListing` | medium | `cms.write`, org-wide | `{ listingId, acceptTerms }` — freeze + send for review. `409 nothing_published`, `409 external_images`, `409 no_source` |
| `marketplace.withdrawListing` | medium | `cms.write`, org-wide | Out of the marketplace or the queue |
| `marketplace.buyTheme` | medium | `billing.write`, org-wide | `{ listingId, stores, acceptTerms }` → `{ purchaseId, checkoutUrl }` — the chosen tier as a Stripe Checkout Session **on the designer's account**. `400 no_such_option`, `409 free_theme`, `own_theme`, `already_owned` (an all-stores licence is held), `seller_unavailable`. Grants nothing |
| `marketplace.confirmPurchase` | low | `billing.write`, org-wide | Asks Stripe (on the designer's account) whether the session is paid; grants the licence when it is. Idempotent. **The success redirect is never proof of payment** |
| `marketplace.installTheme` | **high** | `cms.write`, org-wide | `{ slug, siteId, acceptTerms, discardUnpublished? }` — through the install route, which stores images first. Re-reads the licence and the listing's own frozen file; `builder.importTheme`'s rules (`applyPackage`); binds a new store to a licence |
| `platform.reviewListing` | medium | operator | Approve (lists the latest version) or reject (note required); in the designer's audit log |
| `platform.delistListing` | **high**, step-up | operator | Take down; reason shown to the designer |

There is no payout or tax handling because there is nothing of Markii's to handle: the designer's
Stripe settings decide both.

## 30. Multi-language content ✅ LIVE (2026-12-03, D55) · migration 0057

Owner decision: **content, under `/{lang}/` paths** — a store's pages, posts, products and
collections get per-language versions served at `/fr/…`, with hreflang links and `llms.txt` per
language, and the fixed storefront labels translated by Markii for a starter set of languages.
Typed client: `lib/api/translations.ts`.

**Languages.** Every store has **its own language** (`sites.defaultLanguage`, `en` unless set) —
what its originals are written in, served at its plain address — and up to **six more**
(`sites.languages`), each served under `/{code}/`: `/fr/`, `/fr/p/shirt`, `/fr/blog/hello`,
`/fr/llms.txt`. The starter set is `en`, `es`, `fr`, `de`, `it`, `pt` (labels in Brazilian
Portuguese), `ja` (`@markii/renderer/languages`). A prefix the store does not offer, **or the store's
own language prefixed** (`/en/…` on an English store), answers 404 — one address per page per
language. Both fields ride on every site payload and are refused by name on `PATCH /api/sites/:id`;
they move only through `translations.setLanguages`.

**What shows in a language.** Translated text where there is some, **the store's own language
everywhere else** — a field, a node, a product, a whole page. A half-translated store is complete,
never broken. **Text only**: prices, images, links, slugs, layout, styles and a
members-only gate are the original's in every language — and so is **which** option or choice a
shopper picks: option values and form choices are translated as labels, never as the values a
variant is matched on or a form posts — a translated navigation menu changes its
labels, never where they point, and a translated members-only post is gated exactly as the original.
**Slugs are not translated**: `/fr/p/shirt`, never `/fr/p/chemise`.

**Translations are live when saved** — like redirects, unlike the design. A translation can only
replace text the original already shows, so there is nothing for a publish step to protect.
**Builder documents are translated from their published copy** (pages, templates, the
header/footer/announcement regions); a page never published answers 404 here. The builder preview
lays translations over the draft by node id, so a node added since publishing shows in the store's
own language until it is published and translated.

**Outdated, derived.** Each saved field stores a hash of the original it translated. When the
original changes, the field reads `outdated` — still shown to shoppers, flagged to the merchant.
Nothing marks it; status is computed per request, so nothing can forget to.

**What else follows the language.** `<link rel="alternate" hreflang>` for every offered language plus
`x-default` on every storefront page; a language switcher in the header (and in the builder's store
links block, `languages: true` by default); `/sitemap.xml` lists every page once per language, each
with all its alternates (the same list from `/fr/sitemap.xml`); each language's `llms.txt` and
`llms-full.txt` are in that language and link the others; Stripe's card form follows the language.
`lang` is set on the storefront's shell element.

**Cart lines** (2026-12-05) are named in the shopper's language: the cart island calls
`/{code}/api/cart…`, the proxy passes the language as it does for pages, and every cart route answers
with the product's translated name and the variant rebuilt from translated option values ("Chemise —
Marine / L"). A language the store does not offer is its own language here, never a 404 — a cart must
keep working under whatever prefix. **Display only**: the order a cart becomes snapshots the store's
own names, because that record is the merchant's.

**Search** (2026-12-05) on `/{code}/search` and `/{code}/api/search` also matches the product's
translated name and description in that language (substring; they rank after full-text hits) and
returns every product in that language. The original still matches, so an English name typed on
`/fr/` is found.

**Order mail** (2026-12-05, **migration 0058**): the cart records the language it was last written
in or checked out under (`carts.language`, set by the cart's `POST`/`PATCH` and by
`POST /{code}/api/checkout/session` — never by a read), and completion copies it to
`orders.language`. Every order email — confirmation, shipping, refund, cancellation, digital delivery
— and the abandoned-cart reminder go out in that language: Markii's wording from
`lib/email/templates/i18n.ts`, the merchant's product and option names from their translations. Null
means the store's own language, which is now what an order placed at the plain address is written in
(it used to be English whatever the store's language). The stored order lines keep the original
names. The reminder links back to `/{code}/cart`. Orders carry it as `language` (`string | null`) in
`GET /api/orders` and `GET /api/orders/:id` (2026-12-07).

**Prices** (2026-12-07) are formatted for the page's language everywhere a shopper reads one —
product, category, search and collection pages, product grids, a template's `{product.price}`, the
variant picker, the cart and order mail: `Intl` with the language's locale (`SiteData.locale`), so
`/fr/` reads `19,99 €` and the cart prints exactly what the product page does (the two disagreed
before — `19.99 EUR` on the page, `€19.99` in the cart). The amount is never converted.
`formatPrice(cents, currency, locale?)` keeps its language-free form without a locale, and the agent
documents (`llms.txt`, `llms-full.txt`) use it, so a machine reads one format in every language.

**Shopper account mail** (2026-12-07): the sign-up route records the storefront language as
`user_metadata.lang`, and the Send Email Hook writes the shopper's account mail in it — the store's
own language otherwise, and only a language the store offers (the field is user-writable, and it
decides wording and nothing else). Staff mail stays English. The sign-in, sign-up and sign-out form
posts redirect back to `/{code}/account`. Supabase's own confirmation link still lands on the plain
`/account`: the redirect allowlist was not changed.

**Storefront refusals are worded in the shopper's language** (2026-12-07). Every refusal a shopper
can meet on the storefront's own routes — cart, checkout, subscription checkout, the account's
memberships, shopper sign-in and sign-up (JSON and the form posts' `?error=`) — carries a message id
(`lib/i18n/errors.ts`) and is said in the request's language: the `/{code}/` prefix when the store
offers it, **otherwise the store's own language**, so a French store's unprefixed cart API answers in
French. **`code`, `status` and `details` never change with the language** — act on those, never on
`message`. The English is byte for byte what these routes always returned, and the same refusal
raised off the storefront (dashboard, MCP, agents) stays English. New: the subscription route's
sign-in refusal carries `details.reason: "sign_in_required"`, which is what the cart island now reads.

**The rest of the storefront followed the same day.** Same language rule throughout, and the
English is unchanged everywhere:

- **Cart notes.** `tax.note` and `shipping.note` are worded by `cartResponse` (its new
  `storeLanguage` option), and so is each `rejectedCodes[].reason.message`. Shipping rate and zone
  names inside a note are the merchant's own and stay as written. The `shipping-rates` route's
  `reason` follows too.
- **Cart line issues.** An `unavailable` issue gained **`cause`** (`removed` | `not_for_sale` |
  `option_gone`) beside its English `reason`. The cart island words every issue from its labels
  with the line's (translated) title. A stock shortage had printed as an empty bullet, because it
  has no `reason`.
- **Rejected discount codes.** The island now shows the reason. A refused code had shown the
  shopper only "Unprocessable Entity", because the 422 carries `codeResult.reason`, not `error`.
- **Downloads.** `/download/{token}` and `/api/download/{token}` answer in the prefix's language, else **the order's
  language** (the link is opened from the receipt), else the store's. Expiry dates use the
  shopper's locale. A merchant's own revocation reason is shown as they wrote it.
- **Forms.** JSON submissions name the field by its translated label (`details.fields[].field`
  is still the field's name).
- **Generic refusals.** On a storefront route, zod's `Invalid input` and the generic 500 get
  Markii's sentence; zod's `details` are untouched.
- **Sign-up.** Supabase's refusals are mapped by `error.code` (email taken, weak password,
  invalid address, rate limited). Unrecognised ones are logged and told as "sign-up did not
  complete" rather than passed through in English. The confirm-your-email notice follows too.
- **Renewals.** The renewal-stopped notice dates in the shopper's locale.
- **Throttling.** The 429 body's first sentence follows the path's language; the agents' note
  stays English.
- **Subscription checkout.** The "card payments not available" refusal follows.

**`<html lang>` is the page's language** now that storefronts have their own root layout
(`app/%5Fsites/[site]/layout.tsx`). Markii's own pages moved under one `app/(platform)` group with
theirs, so navigating inside the dashboard is unchanged. URLs no route matches get
`app/global-not-found.tsx`. A storefront 404 is now a page in its language.

**The storefront read API follows too** (2026-12-08, §23): the same routes under `/{code}/`
answer with the translations applied — products, option labels, collections, posts, builder pages
and the published design's documents, forms — and `GET /api/store` names the answer's `language`,
the store's `defaultLanguage` and every offered language with its root `url`.

**The Next.js export follows too** (2026-12-08): every page sits under `app/[lang]/` in the
scaffold, and the export's own `proxy.ts` rewrites an unprefixed path to `lang = "_"` (the store's
own language) while `/fr/…` passes through — so the export answers at the same addresses Markii does.
Each page reads the read API under its prefix, draws Markii's labels in that language with its
`Intl` locale, sets `<html lang>`, and emits the switcher and `hreflang` links; carts are built under
the prefix, so the hosted checkout and the order's emails follow. Its 404 is worded too (the proxy
passes the language on `x-store-language`, set only there, for the one page with no route
parameter). Pages render per request; their reads are cached for a minute.

**Not translated yet** (stated, not hidden): Stripe's own failure reasons (passed through as
Stripe wrote them) and refusals from routes outside the storefront tree.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/sites/:idOrSlug/translations` | `{ siteId, defaultLanguage, languages, available[{ code, name, nativeName }], items[] }` — `items` are the things holding a translation: `{ language, kind, entityId, label, fieldCount, translated, outdated, updatedBy, updatedAt }`. A thing absent is untranslated everywhere. `cms.read` |
| `GET` | `/api/sites/:idOrSlug/translations/:kind/:entityId` | `kind` is `product`, `collection`, `post`, `document` (a builder document's id) or `form` (2026-12-05). `{ siteId, kind, entityId, label, defaultLanguage, languages[{ code, offered, fields[{ key, original, translation, state }], updatedBy, updatedAt }] }` — offered languages first, then any holding translations the store does not offer yet. `state` is `missing`, `current` or `outdated`. `404` for a document never published. `cms.read` |

**Field keys.** Products: `name`, `description`, and for each option `option.{name}` (its name) and
`option.{name}.values` (`string[]`, one per original value, in order) — **keyed by the option's
name**, because `catalog.setProductOptions` re-creates option rows and an id would orphan every
translation; a renamed option starts untranslated. Forms: `name`, `submitLabel`, `successMessage`,
and per field `field.{fieldName}.label`, `.placeholder`, `.options` (`string[]`). **A translated
list of choices is shown only while it is `current`** — matched by position, a list translated
before the merchant reordered the original would put one choice's label on another, so an outdated
one shows the original until it is re-translated. A menu's links (`navMenu` `items`, offered as
`[{ label }]`, never the address) follow the same rule. Collections: `title`, `description`. Posts: `title`,
`excerpt`, `body` (Markdown), `coverAlt`, `seo.title`, `seo.description`. Documents: `title`,
`seo.title`, `seo.description`, and `node.{nodeId}.{prop}` for each text prop of each node —
section label, heading text, text Markdown, image alt and caption, button label, video title, list
items (`string[]`), accordion items (`{ title, body }[]`), FAQ items (`{ question, answer }[]`),
testimonial quote/author/role, repeater empty text, nav menu label and link labels, brand logo alt.
List values need **one entry per original item, in order**. Each value is checked against the block's
own schema with the translation applied, and against the original field's length limit.

| Action | Risk | Permission | What |
|---|---|---|---|
| `translations.setLanguages` | medium | `cms.write` | `{ siteId, defaultLanguage?, languages }` — `languages` excludes the store's own and holds at most six. Live at once: adding one makes every `/{code}/` page answer. Undoable |
| `translations.setCatalog` | low | `catalog.write` | `{ siteId, language, kind: "product" \| "collection", entityId, fields: { key: value \| null } }` — saves the fields given and leaves the rest; `null` or empty text removes one. `language` is any storefront language but the store's own, so a store may prepare one before offering it. `400 VALIDATION_ERROR` with `details.field` = `fields.{key}`. Undoable (each changed field put back) |
| `translations.setContent` | low | `cms.write` | The same for `kind: "post" \| "document" \| "form"` |

Store export carries translations (`contentTranslations`, ids remapped on import). No agent may write
a translation yet.

## Build-order notes

**§1–8 are built.** Seed data (3 sites, ~30 products, categories, orders + traffic) ships via
`pnpm db:seed`, so every live list/analytics/finances screen renders non-empty.

Remaining order follows the v3 phases in `docs/PLAN.md` §7 — **not** the section numbering here:

| Phase | Sections | Why this order |
|---|---|---|
| **A** | §16 | Auth/orgs block everything; every existing route becomes org-scoped |
| **B** | §17 | Metering must be designed into the order pipeline, not retrofitted over it |
| **C** | §18, §13, **§22 registry** | Cart, checkout, variants, customers — the actual commerce gap. Build `defineAction` here so mutations never need refactoring later |
| **D** | §19 + §22's MCP server | Builder actions and MCP on top of the registry already built in C |
| **E** | §9–12, §14, §15 | The AI layer, on top of a real platform. Built except most of §11 and §15 (D159) |
| **F** | §20, then §21 | Chargeback Assist, then the Agent Ops chat product **last** |

**Frontend rule while any of this is pending:** define the typed service in `lib/api/*` with the
method names from `docs/PLAN.md`, and render *configuration required* / *not yet measured* /
*coming soon*. Do not add fixtures, mock route handlers, or placeholder numbers.

**Money rule, everywhere:** integer minor units, explicit currency on every amount, no float math,
and `Minor`-suffixed field names on all new fields. §1–8 use the older `Cents` suffix — leave those
alone rather than churning a live contract.
