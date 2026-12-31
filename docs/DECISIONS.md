# Markii — Decision Register

Open decisions that gate planning or building. One row per decision, with a recommendation so the
default is never "nobody decided."

**Status:** 🔴 blocking · 🟠 phase-gated · 🔵 gap (not planned anywhere yet) · ✅ resolved

Owner is the person who decides, not the person who implements. Record the answer *in this file*
when it's made, with the date — then update the doc it affects.

---

> **Status as of 2026-07-29: all items resolved.** Nothing blocks the start of build. The tables
> below keep each decision with its reasoning so it can be revisited rather than re-argued; struck
> rows link to the detail section that records the call. New decisions get appended here.

## 🔴 Was blocking — resolved

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| ~~D1~~ | ~~Price points, thresholds, fee rates~~ | ⚠️ **SUPERSEDED by D39** (2026-08-06). Was: accepted as proposed (owner, 2026-07-29) — $150k/$750k/$3M at 0.5%/0.4%/0.3% | — |
| ~~D39~~ | ~~Split fee schedule: physical vs digital~~ | ✅ **Owner, 2026-08-06.** Thresholds $1k / $50k / $100k, **applied separately to each class**; above them 1.5%/0.5%/0.25% physical and 3%/1.5%/0.5% digital — §"Split fee schedule — D39" | Replaces D1's single rate |
| ~~D42~~ | ~~Plan prices: proposed → final~~ | ✅ **Owner, 2026-08-10.** $19/$49/$129 monthly and $15/$39/$99 annual-per-month are **signed off and publishable**. `GET /api/billing/plans` now returns `status: "final"`. Add-on prices were not part of it; Chargeback Assist's is D166 | Live Stripe Prices still need `pnpm stripe:prices --apply --allow-live` with a live key |
| ~~D2~~ | ~~Margin check~~ | ✅ **Costed 2026-07-29 — D1 holds.** ~92% margin at 1,000 merchants, ~83% at 100. Watch items: media usage (G5), support load (G4) — §"Unit economics — D2" | — |
| ~~D40~~ | ~~MFA scope~~ | ✅ **Owner, 2026-08-07 — ✅ BUILT 2026-08-08.** Mandatory for every merchant; **shoppers excluded**. TOTP + recovery codes + step-up, enforced in `getSession()` and `invokeAction`. §"MFA scope — D40". **Screens built too** (verified 2026-08-10: `/mfa` enrol/challenge/recover + `MfaStepUpProvider`, 16 integration tests) | — |
| ~~D41~~ | ~~Scheduled billing & the `system` actor over HTTP~~ | ✅ **Assistant call, 2026-08-10 — ✅ BUILT.** Vercel Cron → `GET /api/cron/billing`, monthly. Runs the `high`-risk `billing.invoiceAssessments` unattended as a `system` actor; `CRON_SECRET` replaces the "never reachable over HTTP" guarantee — §"Scheduled billing — D41" | Owner may override the §22 rule 3 exception |
| ~~D28~~ | ~~POS / in-person retail~~ | ✅ **Deliberate no, not a deferral** (owner, 2026-07-29). Hardware, card-present certification, offline sync, and a retail support model make it a different company. Do not design for it | — |
| ~~D3~~ | ~~Auth provider~~ | ✅ **Supabase Auth** (owner, 2026-07-29 — superseded Neon Auth when D6 chose Supabase). Same six verifications apply — §"Auth — D3" | — |
| ~~D4~~ | ~~Stripe integration model~~ | ✅ **Connect Standard** (owner, 2026-07-29). Express optional later, never penalized — **built as Markii Payments, D56**. Direct API keys considered and dropped. **Markii does not negotiate rates on merchants' behalf** — see §D4 | — |
| ~~D5~~ | ~~Beachhead segment~~ | ✅ **Creators & digital-goods / membership sellers** (assistant call, 2026-07-29 — owner may override). See §"Beachhead — D5" | — |
| ~~D27~~ | ~~Marketing email / campaigns~~ | ✅ **Integrate ESPs as Channels; no native campaigns at launch** (owner, 2026-07-29). Abandoned cart ships free. Native campaigns only as a later paid add-on — §"Marketing email — D27" | — |
| ~~D6~~ | ~~Data architecture~~ | ✅ **Supabase** (owner, 2026-07-29) — replaces Neon for database, auth, and file storage. Latency still solved by **caching, not a distributed DB**. Migration plan in §"Data architecture" | — |
| ~~D26~~ | ~~Distribution model~~ | ✅ **Both — open/public source *and* hosted cloud** (owner, 2026-07-29). **Licence still unchosen — see §"Distribution — D26"** | Licence choice blocks any external contribution |


### Authorization on the v1 REST surface — closed 2026-08-11

**`orgHandler` authorizes every role when `permission` is omitted**, and there is no default. That
is defensible for read routes and was silently catastrophic for the §1–8 write routes, which were
written before roles existed and never had one added. Every one of them was reachable by `viewer`.

The sharpest case was **the x402 payout destination, reopened through a second route**.
`PUT /api/integrations/:provider` had been converted to actions precisely so changing the wallet
would need `billing.write` plus a fresh MFA factor. Nobody looked at `PATCH /api/sites/:id`, which
wrote the same field through `{ ...input }` with no check at all — and `sites.wallet_address` is
`payTo` at checkout, so it was the live destination. Verified: a `viewer` editing a storefront
returned **200**.

Two changes:

- **`walletAddress` is gone from `siteCreateSchema`** and refused *by name* on both site routes
  (`assertNoRedirectedSiteFields`). Refused rather than stripped, because a caller who believes
  they changed a payout address and did not is worse off than one who got an error. Refused for the
  **owner** too — this is about the field only ever moving through the step-up path, not about role.
- **Every mutating REST route now passes a `permission`**: `cms.write` for sites, `catalog.write`
  for products, categories, import, uploads, and the Google feed sync; `cms.read` for `preview`,
  which writes nothing. Only `actions/[id]` and `integrations/[provider]` may omit it — they
  delegate to `invokeAction`, which authorizes against the action's own permission (§22 rule 4).

**The test that should have caught this was passing for the wrong reason**, and that is the more
durable lesson. `Client` in the integration helpers *replaced* its whole cookie jar on every
`Set-Cookie`, so after `POST /api/org/switch` — which sets only the active-org preference — the
Supabase auth cookies were discarded and every later request 401'd. Since `refused()` accepts any
4xx, the existing "a viewer cannot change the payout address" test passed while proving only that
an unauthenticated caller is turned away; it would have passed with the permission check deleted.

The jar now merges. **A test asserting a refusal must first assert the session was live** — the new
tests check `/api/me` returns 200 with the expected org and role before trusting any 403, and pin
`403` specifically rather than "any 4xx".

---

### Custom domains need proof of ownership — closed 2026-08-14

**`sites.custom_domain` was free text, and `proxy.ts` routes on it.** Any role with `cms.write`
could write any hostname into the routing table, with nothing asking whether the org owned it. That
is a claim on someone else's domain that lies dormant and activates on its own: a lapsed
registration, a stale DNS record, a merchant part-way through migrating to Markii — the moment the
host resolves here, the squatter's storefront answers for it.

The column had no uniqueness either, and `resolveCustomDomain` takes `limit 1`. Two sites holding
one hostname meant whichever row the planner returned won, and that could change between
deployments — a coin-flip between two merchants' storefronts, with no error anywhere.

Ownership is now a DNS **TXT** nonce at `_markii-verify.{domain}`, and **only a `verified` row
resolves**. Four decisions inside that are worth keeping:

- **The exclusivity index is partial** (`WHERE domain_status = 'verified'`). A global unique index
  would let anyone park a *pending* claim on a hostname and lock its real owner out of ever
  connecting it. Several orgs may hold unverified claims on the same host at once; only proof is
  exclusive, and the index is where that is enforced rather than in a check-then-write that races.
- **Ownership gates; pointing does not.** The CNAME/A record that actually delivers traffic is
  *reported* (`pointsToMarkii`), never required. It propagates on its own schedule, and a domain
  that is owned but not yet pointed simply receives nothing — failing verification on it would tell
  a merchant who did everything right that they failed.
- **Nothing ever un-verifies.** A DNS read that fails is recorded and not applied. Otherwise a
  resolver blip during a routine check takes a live storefront offline, which is a far worse
  outcome than a stale `verified` on a domain whose owner has moved on.
- **`storefrontUrl` ignores an unverified domain.** It feeds the dashboard, order emails,
  `llms.txt`, and every JSON-LD `url`. Printing a hostname that routes nothing would put a dead
  address in front of shoppers and agents; the Markii subdomain always answers.

Existing rows were **grandfathered where uncontested** — a live storefront must not go dark because
verification arrived — and contested hostnames dropped to `pending` on both sides, since there is
no honest way to pick a winner among claims that were never checked.

**This is the fourth instance of the same shape** as the payout-address holes and the cross-tenant
tier: a field reachable through `{ ...input }` on a route, with the check that should govern it
living somewhere else or nowhere. `customDomain` now joins `walletAddress` in
`SITE_FIELDS_ELSEWHERE` and is refused *by name*, and it moves only through `domains.*` in the
action registry.

---

### Cross-tenant tier hole — found and closed 2026-08-11

**Adding membership fields to the product form opened a cross-tenant write.**
`requiresTierId` and `grantsTierId` were added to `productCreateSchema` so the new product form
could set them. Before that, zod stripped them silently, so nothing validated them and nothing
needed to — the moment they were accepted, `POST /api/products` and `PATCH /api/products/:id`
wrote them straight through `{ ...input }` with no ownership check.

The FK to `membership_tiers` proves a tier **exists**, not who owns it. Verified exploitable:
org B creating a product with org A's `grantsTierId` returned **201**. `grantMembershipsForOrder`
joins the tier with no site scope of its own, so a sale would write a membership row pointing at
another merchant's tier and return that tier's **name** to the buying shopper.

Closed by `assertTiersOnSite` (`lib/queries.ts`), called from both write paths — validated at the
write, because the read paths are many and the write paths are two. Answers `404` rather than
`403`: confirming a tier exists on someone else's store is itself a leak. Regression test in
`tests/integration/tenancy.test.ts`, **confirmed to fail without the guard**.

**The pattern is what to remember.** This is the third instance of the same shape: the integrations
route mutating outside the registry with no permission check, `PUT /api/integrations/:provider`
letting a viewer change the payout address, and now this. Each time, a field became reachable and
the ownership check did not come with it. **Widening an input schema is a tenancy change.**

---

### Scheduled billing — D41 (assistant call, 2026-08-10)

**The problem was an absence.** The threshold fee engine, the meter, period close, and fee
invoicing were all built and all correct, and nothing called them on a schedule. A merchant could
cross their GMV threshold by any margin and never be charged. Threshold pricing is the
differentiator in `docs/PRICING.md`, so this was the gap between a pricing model and a pricing page.

`GET /api/cron/billing`, `0 3 1 * *` via `vercel.json`. Two decisions inside it are worth recording
because both trade against rules stated elsewhere.

**1. A `system` actor is now mintable over HTTP.**

`authorize()` grants a `system` actor every permission without consulting a role, and
`assertStepUp()` waives its second factor. Both were justified by the same comment — system actors
are "migrations, seeds, cron… never reachable over HTTP". A cron job on Vercel *is* an HTTPS request
and nothing else, so shipping one makes that sentence false and converts both bypasses into a hole.

**`CRON_SECRET` is what replaces it.** `lib/cron/auth.ts` is the only code permitted to mint a system
actor from a request, and three properties are load-bearing:

- **A missing secret refuses (503).** Not "allows in development" — an unset variable making the
  endpoint public would hand any caller on the internet an actor that authorizes everything and
  skips MFA. That is the worst default available, and a `?? ""` produces it silently.
- **Constant-time comparison.** The endpoint is unauthenticated by definition and can be probed
  freely, which is exactly the condition a `===` leaks a secret under.
- **A secret under 32 characters refuses.** A guessable secret protecting a permission bypass is not
  protection, and this is the last point anyone would notice.

*Alternatives considered.* Vercel's own `x-vercel-cron` header — rejected, it is not a secret and can
be sent by anyone. A dedicated API token with `billing.write` — rejected: it would need step-up
exemption anyway, and it would put a standing money-moving credential in the token table where a
merchant-facing screen lists it.

**2. The scheduler runs a `high`-risk action unattended, which §22 rule 3 says must not happen.**

Rule 3 states that `high` actions "always require human approval and cannot be configured to
auto-run", and `billing.invoiceAssessments` is `high`. This is a deliberate, narrow exception, and
the reasoning is that rule 3 is aimed at an **agent** proposing a charge on a merchant's behalf. The
cron is the same trust domain as the Stripe webhook that already extends memberships unattended: the
platform operating its own billing cycle on its own timetable. It is bounded by properties the
action already had — each assessment bills at most once, every unsafe case is refused individually
by `assessmentBillable`, and every invocation writes an audit row.

`billing.closePeriod` was deliberately **not** made `high` for this reason: it measures and bills
nothing, so the scheduler needs only one exception rather than two. Keeping close and invoice as
separate steps is what makes that split possible at all.

**Open for the owner to override:** if the rule-3 exception is unacceptable, the fallback is a cron
that closes periods only and leaves invoicing to a human — merchants would then be billed when
someone remembers, which is the status quo this decision exists to end.

---

### MFA scope — D40 (owner, 2026-08-07)

**MFA is mandatory for every merchant account** — at sign-up, at every sign-in, and again as a
step-up before sensitive changes. **Shoppers are never affected.**

Three mechanisms:

1. **Enrolment at account creation.** A merchant account is not usable until a factor is enrolled.
2. **Challenge at every sign-in.** The session reaches `aal2` or it does not reach the dashboard.
3. **Step-up re-authentication on sensitive changes** — a *fresh* `aal2` challenge, valid for a short
   window ("sudo mode"), required again for the next sensitive action. Distinct from (2): having
   signed in with MFA an hour ago is not consent to change where the money goes now.

**This supersedes the earlier payment-scoped version of this decision** (same day). That version
required MFA only once an org turned on an "accept payments" toggle, on proportionality grounds — an
org with no rail has nothing worth stealing. Mandatory-always is the stricter call and it is the one
that stands: it removes an entire class of "not protected yet" window, and it means the payments
toggle needs no enrolment gate of its own, because enrolment already happened at sign-up. The toggle
may still exist as a deliberate opt-in to taking money; it is simply no longer what triggers MFA.

**Shoppers are excluded, and this is load-bearing** (confirmed 2026-08-07). Staff and storefront
customers share one Supabase project (D32), so "require MFA" must key on `user_kind === "staff"` —
the marker only the service role can write. Forcing a second factor on storefront shoppers would
wreck merchants' conversion; they are the merchant's customers, not ours, and a membership buyer is
not an admin.

It would also be **bypassable**, which is the stronger reason. Guest checkout exists — a shopper who
declines TOTP simply does not make an account and still buys, downloads, and receives licence keys.
Mandatory shopper MFA would impose the full friction on the people who *do* register while
protecting nothing an attacker could not reach by not registering. Making it meaningful would mean
removing guest checkout, which is a much larger commerce decision and not on the table.

Where shopper accounts *are* worth protecting, the answer is **step-up on specific actions** rather
than a blanket challenge: re-auth before changing the account email (the recovery vector) and before
re-issuing download links or licence keys. An account takeover then yields a list of past orders and
nothing carryable. Not built.

**Two consequences of mandatory-at-every-sign-in, both easy to discover too late:**

- **Recovery codes stop being optional and become ship-blocking.** When MFA gated only
  payment-accepting orgs, a lost phone was a bad day for a few merchants. Now it locks *every*
  merchant out of *everything*, with a hand-run service-role reset as the only way back. Supabase
  ships TOTP but no backup codes, so these have to be built — hashed, single-use — in the same
  change as enrolment, not after it.
- **The integration suite signs merchants in constantly.** `signUpMerchant` runs in most of the ten
  test files, so a sign-in that demands `aal2` breaks the entire suite at once. TOTP is computable,
  so the fix is for the helper to enrol a factor and derive codes itself — the suite should exercise
  the real MFA path rather than bypass it behind an env flag, which would leave the thing every
  merchant depends on untested.

**What counts as sensitive**, in rough order of what an attacker would actually want:

| Change | Why |
|---|---|
| **x402 wallet address** | **This is the money destination.** Changing it redirects a merchant's revenue to the attacker. Today it is a plain authenticated write (`PUT /api/integrations/x402`) — the single highest-value target in the product, with no step-up on it |
| The payments toggle itself | Turning it off, or on, changes whether money can move |
| Stripe connect / disconnect | Same, for the card rail |
| Staff roles and invites | Privilege escalation — an attacker grants themselves a second way in |
| API token creation | Persistent access that outlives the session and skips it entirely |
| Email / phone changes | Account-recovery vectors; owning these owns the account |
| Disabling MFA | Obvious, and easy to forget |

**Step-up belongs in the action registry, not in route handlers.** §22 rule 1 means there is exactly
one mutation path, so a `requiresStepUp` check beside the existing `riskTier` covers the UI, the
HTTP API, agent tools, and MCP simultaneously — and **an agent cannot route around it**, which is
the whole reason the registry exists. Adding the check per-route would leave the agent path open.

**Still to settle when it is built:**

- **What "accepting payments" means in code.** `chargesEnabled === "true"` for Stripe (connected is
  *not* enough — Stripe gates charges behind verification), or a wallet address on a purchasable
  store for x402. Both rails, since they are peers.
- **The requirement is per-org, but the session is not.** Staff may belong to several orgs, so the
  check belongs where the *active org* is resolved (`getSession`), not at sign-in.
- **Recovery codes are the hard part, not TOTP.** Supabase ships TOTP (`auth.mfa.*`) but **no backup
  codes**. Without our own, a lost phone means a lost store, recoverable only by a service-role
  reset by hand.
- **Enforcement is `aal2`, not enrolment.** Supabase keeps a session at `aal1` until challenged;
  treating "has a factor enrolled" as protected is decoration.

**Built 2026-08-08**, except the enrolment and challenge screens. What shipped, and what building it
turned up:

- **Enforcement is in `getSession()`**, not in the wrappers. `requireSession` (`/api/me`) and
  `requireAuthContext` (every `orgHandler` route) are both real entry points; the first version
  guarded only the second, and `/api/me` served unenrolled merchants until the tests said so.
- **`403 MFA_REQUIRED`, never `401`** — the caller is authenticated, and a 401 loops them.
- **API tokens are exempt.** A scoped token is its own credential minted by an already-protected
  session; refusing it breaks integrations while protecting nothing its holder could not reach.
- **Step-up reads the AMR timestamp, not `aal2`**, with a 15-minute window. The first implementation
  read the claim from the wrong property and always saw `undefined`, so it refused *every* marked
  action — it failed closed, but the integration suite is what noticed, which is why the arithmetic
  now has unit tests.
- **The sequencing concern above was overstated.** Page routes are unguarded, but every screen reads
  data through `/api/*`, all of which funnels through `getSession`. The middleware gap is a UX
  problem (a shell that renders then errors), not data exposure.

**Known: recovery codes do not cascade.** `mfa_recovery_codes.user_id` points at `auth.users` with
deliberately no foreign key — that schema belongs to `supabase_auth_admin`, and coupling the
migration chain to it is the trade `staff.user_id` already declined. So deleting a user leaves ten
rows behind, and nothing sweeps them.

They are **inert**, not exposed: spending a code requires an authenticated session, and there is no
account left to authenticate as. So this is unbounded growth rather than a hole. It showed up first
in the test suite, which was accumulating ten rows per fixture per run (2,390 orphans before it was
noticed) — `removeMerchant` now clears them. In production there is no user-deletion path in Markii
at all today; if one is ever added, it must clear these in the same transaction, because there will
be no scheduler to sweep them afterwards.

**It also uncovered a live privilege hole, which is the part worth remembering.** Converting
`/api/integrations/:provider` into actions — so `requiresStepUp` had somewhere to attach — revealed
the route ran under `orgHandler` with **no `permission` option at all**. Any authenticated staff
member could change the x402 wallet address: the payout destination. That includes `analyst` and
`viewer`, whose role definitions read "reporting only — deliberately no write anywhere".

Both the missing permission and the missing step-up existed for the same reason: the route mutated
outside the registry. That is an argument for §22 rule 1, not an exception to it. It is now
`integrations.connect` / `integrations.disconnect` — `billing.write` (owner and administrator only),
`riskTier: "high"`, `requiresStepUp`, and a diff carrying the old and new wallet address, so "who
redirected the payout, and when" has an answer for the first time.

### Split fee schedule — D39 (owner, 2026-08-06)

**Replaces D1's single threshold and single rate.**

| | Starter | Growth | Scale |
|---|---|---|---|
| Threshold (T12 net sales, **per class**; one a calendar year for both since D120; **now $500 / $10k / $30k, D179**) | $1k | $50k | $100k |
| Physical above threshold (**now 1.5% / 1% / 0.75%, D179**) | 1.5% | 0.5% | 0.25% |
| Digital / memberships above threshold (**now 3% / 2% / 1.5%, D179**) | 3% | 1.5% | 0.5% |

**The threshold is applied to each class independently.** A Growth merchant with $40k physical and
$40k digital is under the $50k line on both and pays nothing, rather than being $30k over a
combined one. This is why `usage_records.product_class` exists and why a period closes into one
`fee_assessments` row per class — a blended rate would be a number no merchant is charged.

**Why the classes differ.** `docs/COMPETITORS.md` (verified 2026-07-29): Squarespace charges **0%**
on physical goods from Core ($29/mo) and Shopify charges 0% if you use Shopify Payments, so there
is no room to undercut on physical. The same Squarespace plan taxes digital goods and memberships
at **5%**, and a creator must reach $99/mo to escape it — that gap is what the digital rate is
priced into, and D5 already names creators and digital sellers as the beachhead.

**What this costs, stated plainly rather than discovered later** (with the thresholds and rates D39 set; D179 has today's figures)**:**

- **"No transaction fee until you're big" is no longer the claim.** At a $1k Starter threshold
  essentially every real merchant pays something. The landing page and `docs/PRICING.md` §1
  principle 3 were rewritten to say "below the threshold" rather than "until you are genuinely big".
- **On physical goods Markii is now the more expensive option** against Squarespace Core at Starter
  and Growth. Break-even against Squarespace Core ($29/mo, 0% physical) versus Markii Starter
  ($15/mo annual, 1.5% above $1k) lands near **$12,200/yr of physical sales** — above that a
  physical-only merchant pays more here, and that does **not** reverse at a higher tier: Scale
  still charges 0.25% on physical where Squarespace charges nothing.
- **On digital goods Markii wins at every volume** on Starter: 3% above $1k against Squarespace
  Core's 5% from the first sale. Against Squarespace **Plus** ($49/mo, 1% digital) versus Markii
  Growth ($39/mo, 1.5% above $50k), Markii is cheaper until roughly **$150k/yr of digital sales**.
- **At the top tier the fee comparison goes the other way.** Squarespace **Advanced** is $99/mo
  with **0% on both** physical and digital; Markii Scale is the same $99/mo with 0.25% / 0.5%
  above $100k. On platform fees alone Squarespace Advanced is cheaper at that price point, so
  Scale has to be sold on storefront count, processor freedom, and the agent layer — never on
  being the cheapest fee.
- The **0% platform fee for bringing your own processor** is untouched on every plan, and remains
  the differentiator that survives this change intact.

**Scale rates were 0% / 0% when D39 was first recorded and changed to 0.25% / 0.5% the same day**
(owner). The $100k Scale threshold is therefore load-bearing rather than decorative — under it a
Scale merchant still pays nothing.

### D4 note — Connect account types, plainly

The underlying question: **is the merchant Stripe's customer, or is Markii?**

| | **Standard** | **Express** | **Custom** |
|---|---|---|---|
| Whose Stripe account | Merchant's own | Platform-tied | Platform-controlled |
| Merchant has a Stripe dashboard | Full | Limited | None |
| Who sets the card rate | Stripe → merchant | Markii | Markii |
| Merchant can negotiate at volume | ✅ | ❌ | ❌ |
| Dispute / negative-balance liability | Merchant | Largely Markii | Markii |
| Onboarding friction | Higher — redirect to Stripe, full KYC | Low — Stripe-hosted, fast | Fully custom |
| Markii's control & margin | Least | More | Most |

**Why this is load-bearing.** `docs/COMPETITORS.md` lists *"your Stripe account, your rates —
negotiate directly at volume"* as a defensible claim. It is **only literally true under Standard**.
Under Express or Custom, Markii sets the merchant's effective rate and the merchant cannot go
negotiate with Stripe, because they are not Stripe's customer — which is structurally the Shopify
Payments model Markii is positioning against.

It also touches a standing principle (`docs/PLAN.md` §3): **never hold merchant funds.** Standard
keeps money flowing merchant↔Stripe with Markii never in the middle. Express and Custom move Markii
closer to being a party to the funds flow, which is where money-transmission questions begin.

**Scope of the block:** Phase A is unaffected. This blocks **Phase B/C**, because the integration
genuinely differs — OAuth connect vs hosted onboarding, how charges are created, who receives
funds, which webhooks matter — and it blocks the public pricing claim.

### Final shape — Connect Standard (owner, 2026-07-29)

**Connect Standard is the integration model.** Express stays a possible later option, not a planned
step. Direct API keys were considered and dropped: their main justification was self-hosting, and
self-hosters supply their own infrastructure, payment provider, database, and auth anyway (D26) —
so the hosted product should not carry the security burden of storing live merchant secrets to
serve a case that does not need it.

> **The paragraph below was changed by D59 (2026-12-21):** the threshold fee is now taken from each card
> sale as `application_fee_amount`. Connect Standard, the merchant's own account and Stripe carrying
> losses all still stand.

**0% platform fee, and no `application_fee_amount` on any charge.** Markii's revenue is the
subscription and the threshold fee, billed on Markii's own invoice — it never touches the
merchant's payment flow. Shopify does the opposite: their processor is the default and merchants
are taxed up to 2% for leaving.

### Should Markii negotiate rates on merchants' behalf? — **No**

The question behind Express/Custom: aggregate all merchant volume under Markii, negotiate a better
blended rate with Stripe, pass it down — the Shopify Payments model. Four reasons not to:

1. **No leverage for years.** Stripe offers meaningful custom pricing only at serious processing
   volume. Promising "we negotiate for you" before that is a promise Markii cannot keep.
2. **Liability inverts.** Express/Custom puts Markii in the funds flow: negative balances, dispute
   liability, fraud exposure. A merchant who accumulates chargebacks and disappears leaves Markii
   holding it. That requires a risk and underwriting function — a team, not a feature.
3. **It reopens money transmission.** Being a party to merchant funds is the exact thing
   `docs/PLAN.md` §3 avoids.
4. **Zero upside under a 0% platform fee.** Under Express the platform is generally responsible for
   Stripe's fees and therefore sets what the merchant pays. With no platform fee, Markii would pay
   Stripe and pass through at cost — administration and liability for no margin. *(Fee-liability
   configuration varies by Connect setup; verify against current Stripe docs before building
   Express.)*

**The benefit is also smaller than it sounds.** Negotiating your own rates only pays off above
roughly **$1M/yr** in volume. Below that a merchant gets Stripe's standard 2.9% + 30¢ whether they
negotiate or not — no leverage either way. So for most of the target market, Standard versus
Express makes **no rate difference at all**; Express only buys smoother onboarding.

**Where the real differentiator sits:** Markii's advantage is not a better rate, it is **no platform
fee on top of the rate** — Shopify charges up to 2% for using your own processor and Squarespace
takes 5% of digital sales. The "negotiate directly at volume" line is a true secondary benefit for
large merchants (they *cannot* do this on Shopify Payments), but it should never be the headline.

### Could Markii absorb processing costs itself? — **No, not at any tier**

Asked and costed 2026-07-29. Processing fees are one to two orders of magnitude larger than
subscription revenue for any real merchant.

| Merchant | Monthly GMV | Stripe fees (~2.9% + 30¢) | Markii revenue | Ratio |
|---|---|---|---|---|
| Starter, 100 orders × $50 | $5,000 | **~$175** | $19 | **9×** |
| Growth, 500 orders × $100 | $50,000 | **~$1,600** | $39 | **41×** |
| Scale, 2,000 orders × $150 | $300,000 | **~$9,300** | $129 | **72×** |

Processing overtakes subscription revenue at roughly **$633/mo GMV on Starter** — every merchant
worth having is past that immediately.

**The liability asymmetry is worse than the cost.** Under Express, a merchant taking $10,000 in
chargebacks beyond their balance leaves the platform holding it — about **44 years** of Starter
subscription revenue from that merchant, or 8+ years from a Scale merchant. One bad actor erases a
cohort.

**Why this is structural, not a pricing tweak.** Shopify can be generous with payments because
processing *is* their revenue and subscriptions are the smaller line. Markii inverted that
deliberately: subscription-only, 0% platform fee. That is a sound model, but it permanently fixes
processing cost at 10–70× per-merchant revenue, so Markii can never subsidize it. Staying out of the
payment flow is the only survivable structure here — not merely a principled preference.

**The one affordable version** is a bounded acquisition promo, never a feature: *"we cover Stripe
fees on your first $1,000 in sales"* costs ~$29 per merchant once, is capped, and can be switched
off. Permanent absorption is off the table at every tier.

**If Express is ever built,** it must stay unpenalized — same subscription price, no platform fee —
and it must pass Stripe's fees through at cost, never absorbed. If it ever becomes the default or is
priced differently, the "your own rates" claim comes down from every surface at the same time.

### Beachhead — D5 (decided: creators & digital-goods sellers)

**Decision made by the assistant on 2026-07-29 so planning can proceed. Easy to override —
it changes onboarding, templates, demo data, and landing copy, not the architecture.**

**The deciding argument is not pricing — it is that Markii's biggest scope gap disappears.**
`docs/PLAN.md` §3 excludes fulfillment logistics entirely: no carrier rates, labels, pick/pack,
3PL, or returns. For a merchant selling courses, templates, memberships, downloads, or licences,
**none of that is ever needed.** The platform's most conspicuous weakness becomes irrelevant for
this segment. No other segment has that property.

Supporting reasons:

1. **A verified, punitive competitor gap.** Squarespace charges **7% / 5% / 1% / 0%** on digital
   content and memberships — a creator pays 5% at $29/mo and must reach **$99/mo** to escape it. At
   0% on every plan, a creator doing $100k/yr in digital sales saves ~**$5,000/year** against
   Squarespace Core. That is a single number, not an architecture story.
2. **Shopify is weak here.** It is a physical-goods platform; digital selling needs third-party apps.
3. **Lowest support burden of any segment** — no shipping questions, no lost-package tickets, no
   returns. Support is the real margin risk at $19/mo (D2), so this compounds directly.
4. **The agent-purchase demo actually completes.** x402 settles instantly with no address and no
   shipping — an agent can genuinely discover, buy, and receive a digital product end to end. For
   physical goods the story stops at "order placed."
5. **Agent-legible by nature.** Digital products have no size, weight, or shipping variables, so
   the readiness score and JSON-LD are clean and simple.

**Risks, honestly:**

- **Chargeback exposure is higher.** Digital goods are a classic fraud and friendly-fraud target
  with no delivery proof. This raises the stakes on D20 (disputes) and G12 (abuse) sooner than a
  physical-goods beachhead would.
- **Bandwidth and storage cost.** Large file delivery hits exactly the line D2 has not yet modeled
  (Supabase Storage + egress). **G5 storage limits become urgent, not deferrable.**
- **Smaller TAM** than physical commerce, and a narrower brand if over-committed to.

**Scope consequence — new P0 work this implies.** Digital selling needs features not currently in
any phase: secure/expiring download delivery, download limits, licence-key issuance, membership and
content gating, and subscription-style recurring access. Fold into **Phase C**; none is large, but
none is currently planned.

**What would change this call:** physical-goods merchants already lined up as design partners; an
investor or demo narrative that needs a conventional store; or storage/bandwidth economics turning
out worse than the D2 model assumes.

**Not a market restriction.** The platform stays general-purpose — this decides who the first
onboarding, templates, demo data, and landing page are built for.

---

## 🟠 Phase-gated

### Before Phase B (billing)
| ID | Decision | Recommendation |
|---|---|---|
| D7 | Threshold basis: trailing 12mo / calendar year / plan year | *Replaced by D120: calendar year.* **Trailing 12 months** (BigCommerce validates it; avoids a January reset cliff) |
| D8 | Fee application: marginal on the excess vs on all sales once crossed | **Marginal** — no cliff, ever |
| ~~D9~~ | ~~Trial length; card required up front?~~ | ⚠️ **SUPERSEDED by D45** (owner, 2026-09-04): **one free calendar month, no card**, then the storefront stops. Was: 14 days, no card |
| D10 | Dunning restriction ladder and grace period | ✅ **Decided 2026-09-14, built the same day.** Grace 7 days (banner + email only) · day 7 hold new storefronts and new API tokens · day 14 hold every write except billing · day 30 storefront stops. Emails day 0, 7, 13 from Markii (Resend); Stripe's own failed-payment emails **off**. Stripe final action **mark unpaid**, never cancel. Threshold fees on a lapsed subscription written off. `docs/API.md` §17 *Dunning* |
| D11 | Do annual prepayers get any threshold credit? | No — keep the model explainable |

### Before Phase C (commerce)
| ID | Decision | Recommendation |
|---|---|---|
| D12 | Fulfillment scope: is manual status + tracking entry enough for launch? | Yes. No carrier rates, labels, 3PL, or returns logistics |
| D13 | Is Orders read-only at launch, or does it include refunds/cancels? | Include refunds and cancels — a store that can't refund isn't usable |
| D14 | Media storage limits per plan | Needs a number; see 🔵 G5 |

### Before Phase D (builder)
| ID | Decision | Recommendation |
|---|---|---|
| D15 | ~~Cloneability / code export~~ | ✅ **Decided 2026-11-19 (D53): yes** — hosted merchants get a full store export a self-hosted Markii imports, and the storefront as a Next.js app on a renderer shared with Markii's own |
| D16 | Raw template-language access, or only the four custom-code levels? | Four levels; revisit if developers ask |
| D17 | Concurrent human↔agent editing conflict policy | Last-write-wins with a visible warning; per-node locking only if testing demands it |
| D18 | May agents auto-execute low-risk builder actions (spacing, alt text)? | Per-store opt-in, default off. High-risk never auto-executes |
| D19 | ~~Theme marketplace; theme export/import between stores~~ | ✅ **Decided 2026-11-19 (D53): yes to both**, on one theme-package format. The renderer package that exports ship is Apache 2.0; the rest stays FSL |

### Before Phase E / F
| ID | Decision | Recommendation |
|---|---|---|
| D20 | Chargeback stance | Visibility free, **no financial guarantee**. Replying with evidence is free too since D165; reminders and win rates are the paid Chargeback Assist (D166) |
| D21 | Does the ops agent touch customer records? | Aggregate only, never individual PII |
| D22 | Scheduled/proactive agent runs ("watch inventory nightly") | Add-on v2; needs its own consent model since it acts unattended |
| D23 | Catalog Health and Agent Readiness — one module or two? | One, at `/dashboard/health` |
| D24 | Is Agent Test Lab plan-gated? | No — consistent with API/MCP on every plan |
| ~~D25~~ | ~~Which channels launch as active / beta / coming soon?~~ | ✅ Settled by D159 (2026-12-28): the page lists what works, and one line says what Markii does not do |

---

## 🔵 Gaps that were unplanned — now resolved

These need a decision before they can even be specced.

| ID | Gap | Note |
|---|---|---|
| ~~G1~~ | ~~Email~~ | ✅ **AWS SES** for merchant mail (own verified domains) · **Resend** for Markii's own platform mail only. Sending identity, shopper-auth hook, and streams all settled — §"Email — G1 in full" |
| ~~G2~~ | ~~Launch countries and currencies~~ | ✅ **US, Canada, UK, Australia first; EU as a fast follow, not a deferral** — the merchant is the seller of record, so Markii is not the taxpayer. §"Remaining gaps resolved" |
| ~~G3~~ | ~~Sales tax on Markii's own subscription~~ | ✅ **Stripe Tax on subscriptions from day one**, register as thresholds are crossed |
| ~~G4~~ | ~~Support model~~ | ✅ **Human escalation on every tier**; first response 2 business days / 1 business day / 8 business hours (Starter / Growth / Scale) |
| ~~G5~~ | ~~Media storage limits~~ | ✅ **Gated per plan, Wix-style — plus bandwidth, which Wix does not gate** (owner, 2026-07-29). See §"Media gates — G5" |
| ~~G6~~ | ~~Storefront search~~ | ✅ **Postgres full-text search** (tsvector), no separate search vendor. Phase C |
| ~~G7~~ | ~~Cookie consent / GDPR~~ | ✅ **Markii's own storefront analytics are cookieless and server-side — no banner needed.** Consent banner is a builder block for merchant-added third-party trackers |
| ~~G8~~ | ~~Uptime, backups, DR~~ | ✅ **No published SLA at launch.** Public status page, Supabase PITR backups, internal RTO/RPO targets. SLA only for a later enterprise tier |
| ~~G9~~ | ~~Domain~~ | ✅ **markii.shop** (owner, 2026-07-29). Trademark deferred. Storefront-subdomain naming flagged — §"Remaining gaps resolved" |
| ~~G10~~ | ~~Team capacity~~ | ✅ **Two people: one frontend, one backend (owner)** (2026-07-29). Forces a smaller launch scope — §"Team & launch scope — G10" |
| ~~G11~~ | ~~Data residency~~ | ✅ **Deferred.** US region at launch; EU region only when a customer contractually requires it. This — not latency — is what would force multi-region |
| ~~G12~~ | ~~Abuse and rate limits~~ | ✅ Per-org API rate limits, storefront fair-use, email verification + SES sending caps for new merchants, manual review above thresholds |

---

## Unit economics — D2 (costed 2026-07-29)

**Verdict: D1's pricing holds.** ~85% gross margin at scale on a $19/mo Starter. But the model is
**scale-dependent**, and the thing that threatens it is not infrastructure.

Vendor rates below are [1P], fetched 2026-07-29. **Everything else is a modeled estimate from
stated assumptions, not a measurement** — re-run against real telemetry once merchants exist.

### Vendor rates

| Vendor | Rate |
|---|---|
| Vercel Pro | $20/user/mo · 1 TB transfer incl., then **$0.15/GB** · invocations **$0.60/1M** · Active CPU **$0.128/hr** · ISR reads **$0.40/1M**, writes **$4/1M** · image transforms **$0.05/1K** · 10M edge requests incl., then **$2/1M** |
| Neon Launch | **$0.106**/CU-hour · **$0.35**/GB-month · scale-to-zero disableable |
| Neon Scale | **$0.222**/CU-hour · **$0.35**/GB-month |
| Resend | Free 3k · Pro $20/50k, $35/100k (**10 domains**) · **Scale $90/100k (1,000 domains)** · ~$0.90/1k overage |
| Stripe Billing | **0.7%** of billing volume (pay-as-you-go) |
| Stripe payments | 2.9% + 30¢ on Markii's own subscription charge |

### Modeled Starter merchant

Assumptions: 1 storefront, 10k pageviews/mo, 100 orders/mo, ~50 MB data, pages served from ISR
cache so the database is off the hot path.

| Line | At ~1,000 merchants | At ~100 merchants |
|---|---|---|
| Vercel (bandwidth-dominated) | ~$0.45 | ~$0.65 |
| Supabase — DB + auth + file storage, amortized | ~$0.25 | **~$1.45** |
| Email — SES merchant mail (~250) + Resend Pro amortized | **~$0.05** | ~$0.23 |
| Stripe on a $19 monthly charge | **~$0.85** | ~$0.85 |
| **Total** | **≈ $1.60** | **≈ $3.20** |
| **Gross margin on $19/mo** | **≈ 92%** | **≈ 83%** |

*Revised 2026-07-29 after D6 (Supabase) and the G1 email split. Both decisions cut cost materially:
Supabase is cheaper than Neon **and absorbs the previously uncosted file-storage line**, while
splitting email keeps Resend on the $20 Pro tier and moves bulk volume to SES at $0.10/1k. Margin
at 100 merchants improved from ~69% to ~83%, which meaningfully softens the early-scale squeeze.*

### Five findings that matter more than the totals

1. **Database compute is a fixed cost, and it is punishing early.** A shared Neon Scale instance at
   ~2 CU is ~$324/mo whether it serves 10 merchants or 1,000. Below roughly **200 merchants**, fixed
   costs dominate and margin compresses toward 60%. This is a funding-runway question, not a pricing
   question — do **not** raise Starter to fix it.
2. **Stripe's 30¢ fixed fee punishes monthly billing.** On a $19 monthly charge, Stripe takes
   ~$0.85 = **4.5% of revenue**. On annual ($180 once) it is ~$6.80/yr = **3.8%**. Annual billing is
   already discounted for the merchant *and* materially cheaper for Markii — worth pushing harder in
   the UI than a typical "save 20%" nudge.
3. **The AI layer must stay rule-based on included plans.** `docs/PLAN.md` promises the readiness
   layer on every tier. If readiness runs live model inference per product, per merchant, it will
   dwarf every line in the table above. Keep the score **deterministic and rule-based** (already the
   plan in `docs/API.md` §9), and confine metered inference to Agent Test Lab and the Agent Ops
   add-on where it is separately paid for.
4. **Resend's domain cap is a real constraint.** Pro allows only **10 domains**; per-merchant
   verified sending domains (§G1) therefore requires **Scale at $90/mo for 1,000 domains**, and
   Enterprise beyond ~1,000 custom-domain merchants. Budget for Scale from the first paying cohort.
5. **Support cost dwarfs infrastructure.** One 15-minute ticket at a $30/hr loaded cost is **$7.50 —
   roughly 40% of a month's Starter revenue**, or about 3× the entire infra bill. Margin at the low
   end is a *support-design* problem: self-serve onboarding, good empty states, and docs are the
   margin lever, not server cost. This directly feeds G4.

### Not yet costed

- **Media storage and egress.** *(Superseded by D62: Vercel Blob.)* Now Supabase Storage ($0.125/GB stored, $0.09/GB egress above
  250 GB) rather than the uncosted Vercel Blob line — rates are known, but real usage is not.
  Model it before answering **G5 (storage limits)**. Unlimited media on a $15 plan remains the most
  plausible way this model breaks, and the D5 beachhead makes file delivery a **core** workload.
- **Bandwidth outliers.** 1 TB covers ~500 modeled merchants, but a single video-heavy or viral
  store can consume it alone. A fair-use policy is needed, not just a storage cap.
- **Neon compute under real load** — the 2 CU assumption is a guess until there is traffic.

### Actions

- Keep D1 as accepted. Do not raise Starter.
- Model Supabase Storage usage against digital-delivery workloads and answer **G5** with a real
  number — the D5 beachhead makes this urgent, not deferrable.
- Add a **fair-use bandwidth policy** to the plan table before launch.
- Treat **200 paying merchants** as the break-even-ish milestone where margin normalizes.
- Design support to be self-serve first (**G4**) — that is where the money actually goes.

---

## Distribution — D26 (decided: both) and the licence question

**Decision: public source + hosted cloud** (owner, 2026-07-29). The repo is already public.

This also largely **answers D15**: if the code is public and self-hostable, "export your store"
stops being a build and becomes documentation.

### Licence: **FSL-1.1-ALv2** (decided 2026-07-29)

**Functional Source License 1.1, Apache 2.0 future licence** — [fsl.software](https://fsl.software/),
verified 2026-07-29.

> A public repo with no `LICENSE` file is **"all rights reserved" by default** — nobody may legally
> self-host it and no external contributor can safely open a PR. Adding this file is the action item.

**What FSL does:** permits running the software for almost any purpose, studying it, modifying it,
and distributing changes. Restricts only **competing commercial use** — someone launching a hosted
"MarkiiCloud" against your own service. Each version **auto-converts to Apache 2.0 two years after
its release**, so it is genuinely Fair Source rather than permanently proprietary.

**Why this one:**

| Option | Verdict |
|---|---|
| MIT / Apache outright | ❌ Anyone — including a major cloud — could host Markii as a competing SaaS. For a business whose entire revenue *is* hosting, that is existential |
| AGPL-3.0 | ❌ Weaker than it looks (a competitor complies by publishing modifications) and many enterprises ban AGPL outright, cutting off buyers |
| BSL | ⚠️ FSL's predecessor. FSL standardizes it, drops the variable "Additional Use Grant," and shortens conversion from **4 years to 2** |
| Elastic License 2.0 | ⚠️ Similar intent but never converts to open source — less community-friendly |
| **FSL-1.1-ALv2** | ✅ Permits self-hosting (the D26 decision), permits contribution, blocks resale-as-a-service, converts to Apache in 2 years |

**Apache rather than the MIT variant** because Apache 2.0 carries an express **patent grant and
patent-retaliation clause** — meaningful for a commercial product — and enterprise legal teams
accept it more readily.

**Ship alongside the licence:**

- `LICENSE` — FSL-1.1-ALv2 template, with the copyright holder set to the legal entity (**G9**)
- `CLA` — a Contributor Licence Agreement (not just a DCO), so relicensing stays possible later.
  CLA Assistant automates this on PRs
- `TRADEMARK.md` — Apache 2.0 explicitly does **not** grant trademark rights, and FSL follows.
  Forks may use the code; they may not call it "Markii". State this plainly
- `NOTICE` or README section listing what is **cloud-only** and therefore not in the repo

⚖️ **Have counsel review before launch.** This is a reasoned recommendation, not legal advice, and
the licence is the one decision here that is expensive to reverse after third parties rely on it.

### Self-hosters bring their own everything (owner, 2026-07-29)

**Self-hosted deployments supply their own infrastructure, payment provider, database, auth, and
email.** Markii ships the code; operating it is theirs.

This is a load-bearing simplification: **the self-hosted variant does not constrain hosted
architecture decisions.** It is why direct Stripe API keys were dropped from D4 — their main
justification was making Connect work for self-hosters, and self-hosters do not need Markii to
solve payments for them. Apply the same test to future decisions: if a design choice exists only to
serve self-hosters, it probably should not shape the hosted product.

### Also decide

- **What is cloud-only?** Candidates: managed hosting, the AI layer's hosted inference, Agent Ops
  billing/metering, analytics pipeline. Self-hosters get the platform; they do not get Markii's
  Stripe platform, managed infrastructure, or free inference.
- **Contribution policy** — CLA/DCO, and whether external PRs are welcome at all pre-launch.
- **Public strategy is now public.** `docs/PRICING.md` and `docs/COMPETITORS.md` are in a public
  repo, so the threshold model, the margin analysis above, and the competitive positioning are
  readable by Shopify, Squarespace, and anyone else. That is a defensible trade — the strategy is
  hard to copy without restructuring their own processor economics — but it should be a **choice**,
  not an accident. If any of it should be private, move it now, before the first external eyes.

---

## Auth — D3 (decided, with open verifications)

**Decision: Supabase Auth** (owner, 2026-07-29). Originally Neon Auth; superseded when **D6** chose
Supabase. The D3↔D6 coupling was flagged when D3 was first decided — this is it resolving.

**Why it fits.** Users live in Markii's own Postgres, so staff records join directly against orgs,
stores, and audit rows — no reconciliation against an external directory, no second source of truth
for "who is this person." Supabase Auth is also the more mature product (better docs, MFA, SSO,
wide adoption), it is included in the plan (100k MAU), and it is open source and self-hostable —
which matters for **D26**.

**Verify before Phase A is locked** — these are requirements the architecture already committed to,
not hypotheticals. Check each against current Neon Auth documentation rather than assumption:

| # | Requirement | Where it comes from |
|---|---|---|
| 1 | **httpOnly cookie sessions**, not `localStorage` tokens | Hard rule in `CLAUDE.md` — merchant custom code runs on storefronts, and XSS there must never reach an admin session. ✅ **Resolved in detail by D30** — "use the SSR integration" was too loose a phrasing and was read as `createBrowserClient`, which cannot set `HttpOnly`. See §"Session transport — D30" |
| 2 | **A user belonging to multiple organizations** | Agencies building stores for clients (`docs/API.md` §16). If unsupported natively, org membership becomes Markii's own table with Neon Auth only supplying identity — workable, but decide deliberately |
| 3 | **MFA**, and org-wide enforcement by an Owner | `docs/API.md` §16 |
| 4 | **Two isolated identity domains** — staff vs storefront customers | Staff auth and shopper accounts must share no session, cookie namespace, or token audience. If Neon Auth cannot cleanly host two separate user pools, **customer accounts need their own solution** (Phase C, §18.3). This is the most likely gap |
| 5 | **SSO/SAML** availability later | Enterprise tier; must not be foreclosed |
| 6 | Scoped machine tokens for API/MCP | Likely Markii's own table regardless — fine, just confirm it isn't fighting the provider |

**Accepted trade-off:** this couples auth to the database vendor. If D6 is ever revisited — most
plausibly for data residency (G11) — auth migrates at the same time as the data. That is a real
cost, but it is a low-probability path and the day-to-day benefit of joinable user records is worth
it. Note it so the coupling is a choice rather than a surprise.

**Fallback if a verification fails:** a managed provider (Clerk via the Vercel Marketplace, Auth0,
Descope) remains the alternative. Requirement 4 is the one most likely to force a split — in which
case the clean shape is Neon Auth for staff, and a separate, simpler mechanism for storefront
customers, which is a normal arrangement for commerce platforms.

---

## Session transport — D30 (resolves D3 item 1)

**Decision: every auth mutation runs server-side, and the browser never holds a Supabase session**
(assistant call, 2026-07-30 — owner may override).

**The conflict this settles.** D3 item 1 said "use the SSR/cookie-based integration, not the default
browser client." That phrasing is ambiguous, and the first implementation took the ambiguous reading:
[`components/auth/auth-form.tsx`](../components/auth/auth-form.tsx) calls
`supabase.auth.signInWithPassword()` on `@supabase/ssr`'s `createBrowserClient`. That *is* the SSR
package, and it *does* keep the session in cookies rather than `localStorage` — so it satisfies the
letter of the rule. It cannot satisfy the intent: **a cookie written by `document.cookie` can never
carry `HttpOnly`.** The session stays readable by any script on the origin, which is the exact
exposure `CLAUDE.md` bans, because merchant custom code runs on storefronts.

The lesson worth keeping: "SSR integration" is not the requirement. **Where the mutation runs** is.

| | Settled shape |
|---|---|
| Where auth mutations run | **Server only** — route handlers under `/api/auth/*` using `createServerClient` (`docs/API.md` §16) |
| What the browser does | Posts credentials to Markii's own origin. The client never calls Supabase Auth directly |
| Cookie flags | `httpOnly: true`, `secure: true`, `sameSite: "lax"` — set on the response, server-side |
| `createBrowserClient` | **Not used anywhere in the dashboard.** Its presence is the smell that this decision was bypassed |
| Session refresh | `proxy.ts` runs the SSR middleware helper on dashboard requests; expiry is never the client's problem |
| How the UI learns who you are | `GET /api/me` — never a client-side session read |
| Cookie adapter shape | `getAll` / `setAll`. The `get`/`set`/`remove` triple is deprecated in `@supabase/ssr` ≥ 0.10 and loses chunked-cookie handling for large sessions |

**The trade-off, stated plainly:** httpOnly sessions mean the browser cannot talk to Supabase
directly — no client-side queries, no Realtime channel authenticated as the user. That is already
the architecture (`CLAUDE.md`: screens call `/api/*` only, never `lib/db`), so today it costs
nothing. Deciding it now is what stops something from quietly coming to depend on browser-side
Supabase and making the fix expensive later.

**Storefront customer auth (§18.3) inherits the same shape** — server-side mutations, httpOnly
cookies, separate cookie name and route namespace. **Superseded in part by D32:** shoppers and staff
now share one Supabase project, so they no longer have separate token audiences. The isolation
requirement survives; the mechanism changed from "different project" to "explicit `user_kind` guard
plus host-only cookies."

---

## Identity isolation — D32 (supersedes part of G1-identity and D3 item 4)

**Decision: one Supabase project for both staff and storefront shoppers** (owner, 2026-07-31,
reversing the two-project split in G1-identity).

**What changed the answer.** Two arguments were originally made for separate projects. On
re-examination only one survives:

| Original argument | Holds? |
|---|---|
| One project allows only one SMTP from-address, so merchant-domain shopper mail needs its own project | **No — this was overstated.** G1 already specifies Supabase's **Send Email Hook**, which picks the sender per merchant from user metadata *within a single project*. The hook solves it; separation was never required for this |
| Separate projects mean separate JWT signing keys, so a shopper token cannot be a structurally valid staff token | **Yes**, but it is defence in depth rather than a fix for a live hole — `getSession()` already resolves a user through their `staff` row, so a shopper with no membership gets `null` → 401. It fails closed today |

**Why one project wins here.** `auth.users` becomes joinable: `customers` can carry a real foreign
key, deletes cascade, and "this shopper and their orders" is one query instead of a reconciliation
against an external directory. Against that, the team is two people with a single support address,
and a second project is a second bill and a second set of credentials to operate.

**Three mitigations are binding, not advisory.** They are what the project split was providing for
free, and they now have to be held deliberately:

1. **Never authorize on `supabase.auth.getUser()` alone.** Membership lookup is the gate. This is
   already how `lib/auth/session.ts` works; the change is that it becomes load-bearing rather than
   incidental, so it must not be bypassed by any future route.
2. **Host-only session cookies — never `domain=.markii.shop`.** A cookie scoped to the parent domain
   flows to every `{slug}.markii.shop` storefront, where merchant custom code runs. That is the D30
   exposure reappearing through a different door.
3. **An explicit `user_kind` on the user record**, checked on every path, so "shopper" and "staff"
   are a stated property rather than something inferred from which table happens to have a row.

**Cost of being wrong, stated plainly.** Splitting later means recreating shopper auth users in a
new project and forcing password resets on real customers. Unpleasant, not impossible. The decision
does not bind until customer accounts ship (§18.3) — nothing built for Phase A assumes either
answer.

**Revisit if** a merchant brings a genuine enterprise security review, or shopper volume starts
driving the auth bill and rate limits in a way that makes separate metering worthwhile.

---

## Checkout totals — D33 (decided while building §18.4, 2026-07-31)

**Decision: a money component carries a `state`, and only *shipping* can block a sale.**

**The problem.** `docs/BACKEND.md` §4 says recompute everything server-side; `CLAUDE.md` says never
imply something happened when it didn't. Discounts (§18.5) and tax and shipping (§18.6) are not
built. Returning `taxMinor: 0` satisfies the first rule and breaks the second — a shopper reading
"$0.00 tax" has been told a fact nobody established. So every component returns
`{ amountMinor, state: "calculated" | "none" | "not_configured", note }`, and the storefront must
render the state, not just the number.

**The harder question was what to do about it**, and the first implementation got it wrong. Gating
checkout on "every component calculated" made *every* checkout unreachable — a verification harness
caught it when an unsupported discount code blocked an otherwise valid sale. The corrected rule
splits the three cases by **who pays for the gap**:

| Component | Today | Blocks checkout? | Why |
|---|---|---|---|
| Discount | `not_configured` when a code is present | **No** | The shopper pays list price — the correct price for the goods — and is told plainly the code did nothing. Refusing would lock a shopper out of a valid sale over a code the store never offered |
| Tax | `none`, stated as tax-inclusive | **No** | Not a guess: §18.6's own "prices-include-tax flag" describes this, it is how most storefronts outside the US work, and it is how this platform has sold since v1. Adding a `$0.00` tax *line* to a total that should carry tax would under-collect — saying prices already include it does not |
| Shipping | `none` if nothing needs it, else `not_configured` | **Yes — 409** | The cost is real and someone pays it. Quoting zero means the merchant does, silently, without agreeing to it |

`totalState: "final" | "provisional"` answers exactly one question — *is this safe to charge?* — and
is the only field a checkout button should read.

**Consequence to know:** a store selling anything with `requiresShipping` cannot check out until
§18.6 lands. That is deliberate and is the strongest argument for doing §18.6 next. Digital goods
and every product predating §18.1 variants check out today, which is also the D5 beachhead.

**Updated 2026-07-31 (§18.6 shipped).** Shipping and tax now come from real configuration, and the
gate widened by one: **tax `not_configured` also blocks**, because a merchant who selected a tax
provider is telling us they collect tax, and completing a sale without it leaves them owing money
they never charged. A store on `provider: "none"` is unaffected and still checks out — the D33
tax-inclusive default is now an explicit setting rather than a hardcoded assumption. Discounts still
never block.

---

## Overselling — D34 (decided while building §18.4, 2026-07-31)

**Decision: `SELECT … FOR UPDATE` on the variant row inside the reservation transaction.**

`docs/BACKEND.md` §4 required "a database transaction or constraint, not an application-level
read-then-write" and did not say which. The lock was chosen over a check constraint because the
inventory level is a **sum over the append-only ledger**, not a column — there is no single value to
constrain. Locking the variant row serialises every checkout touching it, so the level read
immediately after cannot be stale by the time the hold is written.

Two supporting choices:

- **Reservations are taken in ascending variant id.** Two carts holding the same two variants in
  opposite orders would deadlock; ordering makes that impossible rather than unlikely.
- **`inventory_reservations` exists alongside the ledger, and is not redundant.** The ledger records
  *movement* and answers "why is this number 3?". The reservations table records *state* — what is
  held, by which session, expiring when — which an append-only ledger cannot express without a
  scan. Release becomes an indexed lookup and the expiry sweeper has something to sweep.

**Verified**, not assumed: 8 concurrent checkouts against 3 units, 6 rounds, exactly 3 winners every
round and never 4.

**The gap this left was closed on 2026-12-25 (D78).** Products with no variants have no ledger and were
not protected by this lock, so two shoppers could both buy the last one. They are now held by the open
checkout itself, checked under a lock on the product row. They still decrement `products.stock`.

---

## Free-shipping thresholds — D35 (decided while building §18.6, 2026-07-31)

**Decision: `minSubtotalMinor` means one thing — an eligibility bound — for every rate type.**

The first implementation overloaded it: a *bound* for `price_based`, and a *free-at line* for
`free_over_threshold`, with `priceMinor` charged below it. A verification harness caught the result
immediately — a rate named "Free over $50" **failed to appear at $40 and charged money at $60**,
which is the opposite of both halves of its name.

`free_over_threshold` is now offered **only** at or above its threshold and is always free;
`priceMinor` is forced to `0` by the action layer so nobody configures a number that can never be
charged. A merchant wanting a price below a threshold and a lower one above it creates two
`price_based` rates, which is what that type is for.

**The general rule this is an instance of:** one field, one meaning. A field whose semantics depend
on a sibling's value cannot be validated coherently, and the failure mode is silent — the rate looks
configured and quietly misprices.

Related: **a selected rate is always re-quoted, never trusted from the cart.** A cart that shrinks
below a free-shipping threshold loses the selection and returns to `provisional` rather than
staying free, which is the same "recompute, never trust" rule as D33 applied to shipping.

---

## Metering base — D36 (bug found and fixed 2026-07-31)

**The `UsageRecord` meters net sales — `subtotal − discounts` — never the order total.**

`docs/PRICING.md` §4.1 already defined this ("excludes: taxes, shipping charges…"), but the §18.4
implementation wrote `session.totalMinor`, which *includes* both. The threshold meter would have
billed merchants against tax they merely collected on a government's behalf and postage they passed
straight through — **and worst for whoever ships the most**, which is the opposite of what a
size-based threshold is meant to measure.

Caught while reading §4.1 to build discounts, not by a test, which is the useful part: the number
was internally consistent and every §18.4 check passed. Only the written definition disagreed with
it. **The lesson is that a figure feeding a pricing decision needs checking against its spec, not
just against itself** — a self-consistent wrong number is invisible.

Now covered by a check asserting the metered amount differs from the charged amount on any order
carrying shipping.

---

## Discount stacking — D37 (decided while building §18.5, 2026-07-31)

**Decision: stacking is opt-in on both sides, and all three `combinesWith` flags default to false.**

A second discount joins the first only if *each one's* flag permits the other's kind
(product / order / shipping). One-sided permission is not enough.

**Why the strict default.** Combinable-by-default is how a store wakes up having sold its catalogue
at 70% off — the failure is silent, fast, and unrecoverable, since the orders are real. The opposite
error, a merchant having to tick a box to run a stacked promotion, costs one support question.
Asymmetric consequences justify the asymmetric default.

**Related rules that fall out of the same reasoning:**

- A `fixed` discount never exceeds the base it applies to, and total discount never exceeds the
  subtotal. An order can reach zero; it can never go negative.
- A discount matching nothing in the cart is **rejected with a reason**, not applied as zero.
- Rejections are specific — ten distinct reasons, including the shopper's current subtotal when they
  are below a minimum. "Invalid code" for all ten leaves someone £2 short with no idea they are £2
  short, and that is a sale lost to a message rather than a price.

**Known race, stated rather than papered over:** two checkouts of a last-remaining use can both
complete, exceeding `usageLimit` by one. The unique key on `(discountId, orderId)` stops one order
counting twice, not two orders racing. Refusing at completion is worse — on the x402 rail the
shopper has already settled on-chain, so it would take their money and give nothing. Closing it
properly needs a reservation like inventory's (D34), which is the right fix if over-redemption ever
costs more than the payments it would strand.

---

## Testing — D38 (decided 2026-07-31, after Phase C)

**Decision: Vitest, two suites split by what they need — `unit` (pure, ~1s, no
dependencies) and `integration` (real HTTP, real database, ~10 min, opt-in).**

**Why a slow suite exists at all.** Every bug found while building §18.4–18.6
lived in the wiring, not the arithmetic, and none was reachable from a unit test:

| Bug | Where it lived |
|---|---|
| Picking a shipping rate wiped the cart's shipping address | `?? null` in request parsing, turning *absent* into *cleared* |
| "Free over $50" withheld below the threshold **and** charged above it | Two functions each correct alone, disagreeing about one field's meaning |
| The metering base included tax and shipping (D36) | Self-consistent; only `docs/PRICING.md` §4.1 disagreed |
| A rejection's `reason.code` overwrote the shopper's discount code | An object spread in a response body |

The concurrency requirement settles it: `docs/BACKEND.md` §4 demands the
last-unit race be solved with a database transaction, and the only way to
demonstrate that is many simultaneous checkouts through the real server against
real Postgres.

**Tests assert against the database, not through the API that wrote the value.**
Reading a write back through the same code proves only that the code agrees with
itself. The tenancy tests are the clearest case — a refusal is not enough, the
row must be unchanged afterwards.

**Safety, because there is one Supabase project.** "Test database" and "database"
are the same thing today, so the integration suite is gated on an explicit
`MARKII_ALLOW_INTEGRATION_TESTS=1` (set only by `pnpm test:integration`), refuses
a `DATABASE_URL` containing `prod`, and checks the dev server up front. Cleanup
order is fixed once in a `Cleanup` helper rather than at each call site.

**Known cost:** ~10 minutes, because every request is a real round trip to a
remote Supabase through the dev server. Worth revisiting with a local Postgres if
it becomes a reason not to run them — the guard and the helpers would not change.

**Not done, deliberately:** no CI wiring yet (the integration suite needs a
database and a server, which is a separate decision), and no component or
end-to-end browser tests — the frontend has not been built against these
contracts yet.

---

## Email — G1 in full

**Provider: Resend** (owner direction, 2026-07-29). Good fit — first-class Next.js/Vercel DX, React
Email for templates, straightforward domain verification. Nothing below is a reason to reconsider;
they are the decisions Resend does not make for you.

### ✅ Decided: two providers, split by whose mail it is (owner, 2026-07-29)

| | **Resend** — Markii's own identity | **AWS SES** — sent on merchants' behalf |
|---|---|---|
| Sending domain | `markii.shop` only | Each merchant's own domain |
| Volume | Low, flat | Scales with merchants × orders |
| **Carries** | Marketing-site contact form · support correspondence · sales enquiries · staff sign-up, verification, password reset, MFA, invites (via Supabase Auth SMTP) · invoices, dunning, payment failures · platform notices to merchants (threshold warnings, dispute deadlines, plan changes) | Order confirmations · shipping and delivery notices · refund and cancellation notices · **digital delivery: download links and licence keys** · abandoned cart · storefront customer-account mail |
| Why this one | Best DX, React Email templates, low volume, one domain | $0.10/1k (9× cheaper), no meaningful domain cap |

**Never sends merchant mail.** Resend is platform-only, permanently.

### Why the split is better than either provider alone

1. **Reputation isolation becomes structural, not procedural.** This was flagged as the main
   platform-scale email risk and had no good answer under a single provider. Now a merchant's bad
   sending lands on SES and **cannot touch Markii's own password-reset or billing mail on Resend**.
   No policy, no shared-pool management — different infrastructure.
2. **Resend never needs the Scale plan.** The $90/mo, 1,000-domain tier existed solely for
   per-merchant sending domains. With merchant mail on SES, Resend only ever sends from
   `markii.shop`, so **Pro at $20/mo is sufficient indefinitely** — its 10-domain cap is irrelevant.
3. **Cost falls sharply.** At 1,000 merchants: SES ~$25 + Resend Pro $20 = **~$45/mo**, versus
   ~$250–350/mo on Resend Scale alone. The gap widens with every merchant.
4. **Each provider does what it is good at** — SES for cheap high-volume multi-domain sending,
   Resend for templated, low-volume mail where deliverability of a password reset actually matters.

### Verify during build

- **Supabase Auth SMTP is configured per project with a single from-address.** That works for staff
  auth on Resend. **Storefront customer auth is a separate identity domain** (§"Auth — D3" item 4,
  §D32 — same project, isolated by guard rather than by token audience)
  and needs *per-merchant* from-addresses — which Supabase's built-in mailer likely cannot do.
  Expect to send shopper account mail through Markii's own SES path rather than Supabase's mailer.
- **Digital delivery mail is the highest-stakes stream** given the D5 beachhead: a download link in
  a spam folder is a support ticket and a refund. Prioritise SES warm-up, DKIM/SPF/DMARC per
  merchant domain, and dedicated IPs ($15–25/mo) for this traffic before scale.
- **SES sandbox escape needs AWS approval** — start that early, it is not instant.

### ✅ Sending identity: the merchant's own verified domain (owner, 2026-07-29)

Merchant mail sends from **the merchant's own verified domain** — they add SPF/DKIM/DMARC records,
SES verifies, mail comes from them. No `noreply@markii.shop` on customer-facing mail, ever.

**The sequencing problem this creates, and the fix.** Verification requires DNS propagation, so a
merchant who sells before verifying would have an order confirmation fail to send — the worst
possible first impression. Resolve it with the environment split that already exists:

- **Test mode:** send from Markii's domain with the merchant's name and reply-to, clearly labeled
  as test. Lets a merchant build and rehearse immediately.
- **Going live requires a verified sending domain** — a blocking item on the publish checklist,
  beside custom domain and payment setup. A store cannot take real orders it cannot confirm.
- **Ongoing:** monitor DKIM/DMARC health per merchant and alert on breakage, since a lapsed DNS
  record silently kills deliverability. Surface status in the domains settings screen.

This is stricter than the earlier recommendation (which deferred verification until after the first
sale) and it is the right call: it trades a little onboarding friction for never sending a customer
an email that looks like phishing.

### ✅ Supabase Auth SMTP with per-merchant senders — use the Send Email Hook

The problem: Supabase Auth's SMTP is configured **per project with a single from-address**, which
works for staff mail on Resend but cannot produce per-merchant senders for shopper account mail.

**The answer is Supabase's Send Email Hook** (verified 2026-07-29). It *replaces* Supabase's
built-in sending and fires on signup confirmation, password recovery, magic link, email change,
reauthentication, MFA, and identity linking. It hands your handler the **user object (including
metadata)** plus the token/redirect data.

Because **you write the hook**, the from-address is entirely yours to choose — Supabase's docs show
a static example, but nothing constrains it. So:

```
shopper auth event
  → Send Email Hook → your handler
  → read store_id from user metadata
  → render template  → SES, from that merchant's verified domain
```

Store `store_id` in the shopper's user metadata at signup and the hook has everything it needs.

**Two identity domains, two configurations:**

| | Staff auth | Shopper auth |
|---|---|---|
| Supabase project | Main | **Separate project** — hard isolation, satisfies §"Auth — D3" item 4 |
| Email path | Built-in SMTP → **Resend** | **Send Email Hook** → your handler → **SES**, merchant's domain |
| From | `markii.shop` | The merchant's verified domain |

**Watch the MAU cost.** Supabase includes 100k monthly active users; shoppers could exceed that
where staff never will. At 1,000 merchants × ~100 active account-holders that is ~100k MAU — right
at the line; at 10,000 merchants roughly $2,900/mo ($0.29/merchant) at $0.00325/MAU. Not alarming,
but track it, and note that guest checkout keeps most shoppers out of the count entirely. If it
ever turns material, rolling a minimal shopper-account system is the fallback.

**Caveats from the docs:** the hook must return 200; email sending stays disabled if the Email
Provider is disabled regardless of the hook; and Secure Email Change requires sending **two**
emails with specific token/hash pairings — handle that explicitly rather than discovering it in
production.

### Alternatives to Resend — costed 2026-07-29

Markii's email shape is unusual: **bulk transactional sent across thousands of merchant domains.**
Per-email price and per-domain limits dominate; fancy campaign tooling does not (campaigns are
handled by the merchant's own ESP — D27).

| Provider | Cost / 1,000 | Sending domains | Notes |
|---|---|---|---|
| **AWS SES** (à la carte) | **$0.10** | No published cap | **9× cheaper than Resend.** No dashboard, templates, or analytics — you build them. Sandbox escape needs AWS approval. Dedicated IPs $24.95/mo (managed $15) |
| SES Essentials | $0.16 → $0.11 at 100M | " | Tiered plan variant |
| **Resend** (current) | **$0.90** → $0.46 at 2.5M | Pro **10** · **Scale 1,000** ($90/mo) | Best DX, React Email templates, fast to ship |
| **Postmark** | **$1.20–1.80** | Basic 5 · Pro 10 · **Platform unlimited** ($18/mo) | Excellent deliverability, separate transactional/broadcast streams — but the most expensive per email |
| **Loops** | Priced per **contact** | n/a | Built for single-brand SaaS, not multi-tenant sending on merchants' behalf. **Not a fit** |

**Modeled spend** (1,000 merchants × ~250 emails/mo = 250k/mo):

| | Monthly | Annual |
|---|---|---|
| AWS SES | **~$25** | ~$300 |
| Resend Scale | ~$250–350 | ~$3,000–4,200 |
| Postmark Platform | ~$306 | ~$3,700 |

At 10,000 merchants (~2.5M/mo) the gap widens to roughly **$250 vs $1,150 vs $3,000** per month.

### Implementation

**`lib/email/` abstracts both providers behind one interface** — `send()`, template rendering, and
domain registration — with routing by stream, not by call site:

```ts
sendPlatformMail(...)   // → Resend, always from markii.shop
sendMerchantMail(...)   // → SES, from the merchant's verified domain
```

Callers pick the *stream*, never the provider. That keeps the split enforceable in one place, makes
the "Resend never sends merchant mail" rule mechanical rather than a convention, and leaves either
side swappable later.

**Not Postmark** — best-in-class deliverability but the highest per-email cost, and Markii's bulk is
multi-domain transactional. **Not Loops** — contact-based pricing built for single-brand SaaS; it
does not model sending on merchants' behalf at all.

### Also to decide

- **Deliverability posture:** shared vs dedicated sending IPs, and reputation isolation between
  merchants — one merchant sending spammy campaigns must not poison everyone else's order
  confirmations. This is the main platform-scale email risk, and it is the strongest argument for
  moving to SES *before* strictly necessary, since dedicated IPs are cheap there.
- **Marketing vs transactional separation.** Order confirmations are transactional and exempt from
  opt-in rules; abandoned-cart and newsletter mail are **not**. Keep them on separate streams with
  separate consent handling, or risk CAN-SPAM/GDPR exposure on the merchant's behalf. Native
  campaigns are deferred entirely — see **D27**.
- **Template customization.** ✅ Resolved by D27: email templates reuse the **builder's node model**
  with an email-safe render target, never a second template system (`docs/BUILDER.md`).
- **Bounce/complaint handling**, suppression lists, and whether a merchant can see their own
  delivery logs.
- **Volume cost per plan** — email is a real per-order cost at $15/mo pricing.

**Honesty rule that applies here:** never show "confirmation sent" unless the provider accepted the
message, and surface bounces to the merchant rather than silently dropping them.

---

## Remaining gaps resolved (2026-07-29)

### G4 — Support model

**Human escalation on every tier**, including Starter. No bot-only dead ends, no "upgrade to talk to
a person."

| Tier | First response target |
|---|---|
| Starter | 2 business days |
| Growth | 1 business day |
| Scale | 8 business hours |

These are **response targets, not contractual SLAs** — no service credits attached (see G8). State
them as targets publicly so they can be met honestly.

Two things follow from D2's finding that one 15-minute ticket costs ~40% of a month's Starter
revenue: **deflection is the margin lever, not response speed.** Invest in docs, in-product empty
states that explain themselves, and a searchable help centre before headcount. And **route by
severity, not by plan** — a Starter merchant whose checkout is broken outranks a Scale merchant
asking a styling question. Plan tiers should set expectations, not gate urgency.

### G9 — Domain: `markii.shop`

Platform, dashboard, docs, marketing, **and merchant storefront subdomains** all live on
**markii.shop**. Trademark work deferred.

`.shop` resolves the concern raised against the earlier `.dev` candidate: `aurora.markii.shop` reads
as a store to a shopper, so **one domain serves both the platform and storefront subdomains** — no
second domain, one certificate story, one brand. Merchants still bring custom domains on top.

**Code references need updating**: the old domain is hardcoded in `lib/importer.ts`,
`components/dashboard/site-card.tsx`, `components/dashboard/create-website-wizard.tsx`,
`app/page.tsx`, and `app/(dashboard)/dashboard/websites/[slug]/page.tsx`. Fold into the Supabase
migration; **`ROOT_DOMAIN` should drive all of it** rather than string literals, so the next domain
change is a config edit rather than a search-and-replace.

### G2 — Launch countries, and how hard the EU really is

**Launch: US, Canada, UK, Australia. EU as wave 2 — a fast follow, not a deferral.** One currency
per store at launch; multi-currency later.

**The EU is much less hard than it first appears, for one structural reason: Markii is not the
taxpayer.** Under Connect Standard (D4) the merchant owns the Stripe account and sells in their own
name, so **the merchant is the seller of record and liable for their own VAT** — exactly as with
Shopify, Squarespace, and Wix, all of which operate in the EU without being the deemed supplier.
Markii's obligation is to provide correct tooling, not to file returns.

**Stripe Tax already covers the machinery** (verified 2026-07-29): rate calculation across all EU
jurisdictions, precise customer-location evidence, **VAT ID validation with automatic reverse
charge** for B2B, **OSS threshold monitoring**, per-jurisdiction reports, and optional filing
through partners (Marosa for the EU).

So the marginal EU work, once Stripe Tax is wired for US/UK anyway, is small:

- VAT-compliant invoice fields
- VAT number capture in merchant onboarding, with OSS registration guidance
- Surfacing Stripe Tax's reports in the dashboard

**The real costs are not technical:**

1. **Support burden.** Merchants ask tax questions. With a two-person team that is expensive.
   Mitigation: **never give tax advice** — link to Stripe's documentation and tell merchants to
   consult a tax professional, and make that boundary explicit in the help centre.
2. **Legal confirmation that Markii is not a "deemed supplier"/"electronic interface."** The
   precedent is strong (every incumbent operates this way), but the EU's deemed-supplier rules do
   catch some platforms. Cheap to confirm with counsel, expensive to get wrong.
3. **Digital goods have no registration threshold for non-EU sellers** — VAT applies from the first
   sale. A US merchant selling one €10 ebook to a German customer triggers obligations. Markii
   should **warn merchants at the point they enable EU sales**, not silently switch it on.

**Why UK first is deliberate:** post-Brexit UK VAT is the same mechanics in a single jurisdiction —
a clean rehearsal for OSS across 27. Prove the pipeline there, then widen.

### G3 — Sales tax on Markii's own subscription — ✅ built 2026-09-13

**Enable Stripe Tax on subscriptions from day one.** Register in jurisdictions as economic nexus
thresholds are crossed rather than pre-emptively. This is Markii's own obligation and is separate
from merchant tax calculation (§18.6).

> **Built** — `lib/billing/platform-tax.ts`, `billing.updateBillingAddress`, and `automatic_tax` on
> every subscription create, change and preview (`docs/API.md` §17). Stripe Tax is **active on the
> platform test account**; whether it is active in **live** mode is a dashboard fact this code reads
> and reports (`tax.reason: tax_not_active`) but cannot set — check it before launch. Two things
> settled while building: tax is decided from a **billing address** the merchant supplies, kept on
> `organizations.billing_address` and written to their Stripe Customer, because Stripe reads the
> Customer's location and `country` alone is not a taxable address anywhere Markii sells; and a
> subscription without one is **created untaxed and reported**, not refused, because refusing would
> take plan purchase away until the address form ships (the form is a frontend job, listed in
> `docs/FRONTEND.md`). Registrations remain to do as thresholds are crossed — with none, every
> calculation is a legitimate zero.

### G6 — Storefront search — ✅ built 2026-09-13

**Postgres full-text search** (`tsvector` + GIN index) over products and content. No separate search
vendor: it is free, it is already in the database, and it is sufficient for a per-store catalog.
Revisit only if relevance complaints appear at scale. Phase C.

Search also helps agents — a `/search?q=` endpoint documented in `agent.md` gives buyer agents a
retrieval path that does not depend on crawling every product page.

> **Built as decided**, with two details settled while building. The vector is a **stored generated
> column**, so nothing that writes a product can forget to update it. The dictionary is **`english`**,
> fixed in the expression (a generated column must be immutable), matching the G2 launch countries;
> a substring fallback on name and SKU covers partial words and other languages, and a per-store
> language belongs on `sites` the day a non-English store asks for it. The endpoint is
> `/api/search?q=` (JSON) beside `/search?q=` (HTML) — the same `searchProducts` behind both, so a
> shopper and an agent asking the same question get the same list.

### G7 — Cookie consent

**Markii's own storefront analytics are server-side and cookieless** — agent and crawler traffic is
logged from request headers, and there is no cross-site tracking. **No consent banner is required
for Markii's own measurement**, which is a genuine advantage over platforms that ship a tracking
cookie by default.

Merchants who add third-party trackers (GA, Meta Pixel) do need consent. Ship a **consent-banner
block in the builder** that gates third-party scripts, so the merchant's obligation is met with
Markii's component rather than a plugin. Never load merchant-added trackers before consent.

### G8 — Uptime, backups, DR

**No published SLA at launch.** Publishing one is a commitment with financial teeth, and there is no
operating history to base it on. Instead: a **public status page**, **Supabase point-in-time
recovery**, documented **internal RTO/RPO targets**, and incident comms in the dashboard. Offer a
contractual SLA later, with an enterprise tier that is priced for it.

Do not advertise "99.9% uptime" before it has been measured for a year — that is the same
never-imply-what-isn't-true rule applied to marketing.

### G11 — Data residency

**Deferred.** US region at launch. Add an EU region only when a customer contractually requires it,
and treat it as its own project (region-partitioned databases with org-level routing), not as a
config flag. This — not latency — is the thing that would force multi-region, per §D6.

### G12 — Abuse and rate limits

- **Per-org API rate limits**, with headroom well above normal dashboard and MCP use. ✅ MCP is
  limited per token (2026-09-07), and ✅ **the REST surface is limited per token too
  (2026-09-15)** — `lib/auth/token-rate-limit.ts`, consumed in `orgHandler`, which is the one
  wrapper every token-authenticated route passes through. Until then the limit met on `/api/mcp`
  was routable around by calling the routes directly with the same token. **Per token rather than
  per org**, matching MCP: the token is the credential that can be revoked, and a merchant who
  mints ten tokens has spent ten of their own budgets on their own org's rows — the shared
  resource G12 protects is the platform, and each token's ceiling bounds that. Cookie sessions
  are deliberately not counted: a dashboard render fans out a dozen calls, and sessions are
  gated on how they come to exist, not how often they read.
- **Storefront fair-use bandwidth** on top of the G5 quotas; throttle rather than hard-cut.
  ✅ **Built 2026-10-07**, in two places. `proxy.ts` counts every storefront request per store and
  client address (`STOREFRONT_RATE_LIMIT`, 240/min) and answers `429` + `Retry-After` — the proxy
  because an App Router page cannot set its own status. `_sites` came **into** the proxy matcher
  for it, or a direct `/_sites/{slug}` request stepped around the throttle. And
  `/download/:token` caps redemptions of one link per UTC day (`DOWNLOAD_RATE_LIMIT`, 10): the
  actual bandwidth control (counted on the `POST` since D133), since a link with no merchant download limit, once shared, was
  otherwise unbounded egress. A throttled download is not counted against the merchant's limit.
- **Trial abuse:** email verification required, and since no card is taken at signup (D9), pair it
  with per-IP/per-domain signup limits and manual review above a threshold. ✅ **The limits are
  built (2026-09-13)** — `lib/auth/rate-limits.ts`, on sign-up, sign-in and password reset, for
  merchants and shoppers, per address and per subject (`docs/API.md` §16). ✅ **Manual review
  has a surface as of 2026-09-15**: the 09:00 cron mails a digest of domains with five or more
  sign-ups in the last day to Markii's inbox (`lib/auth/signup-review.ts`, §25). It reads
  `organizations.billing_email` rather than the limiter's counters, which hold hashes on purpose.
  Sent only when something crosses the threshold, never for the platform's own domain, and it
  enforces nothing — a burst from an agency onboarding clients looks exactly like one from a
  disposable-mail service, and telling them apart is a person's job. ✅ **And the action a
  person then takes exists as of the same day**: `POST`/`DELETE /api/admin/orgs/:id/suspend`
  (`docs/API.md` §26). **Operators are a signed-in staff session on `PLATFORM_OPERATOR_EMAILS`**
  — a session so MFA and step-up apply, an allowlist because nothing in the data model says
  "works at Markii"; not a shared secret, which cannot say *who*, and not an API token, which is
  org-scoped and MFA-exempt. The mutation is a registry action with a new `operator` actor kind
  whose `orgId` is the target, holding `platform.*` and nothing else — so it is audited in the
  merchant's own log as "Markii operator" and cannot be used to edit their catalog. Suspension is
  a timestamp derived into standing on every request, ahead of billing, held until an operator
  lifts it: paying does not. The reason is written to the merchant's audit log on purpose.
  ✅ **Operators can reset a merchant's MFA** (2026-09-25, `platform.resetMfa`): the one action an
  impersonator wants support to take, so it requires a written note on how identity was confirmed
  (visible to the merchant in their audit log), always mails the account's own address, ends
  every session, and cannot be used by an operator on themselves.
- **SES sending caps for new merchants** until sending reputation is established — this protects
  every other merchant's deliverability, which is the shared resource most easily poisoned.
  ✅ **Built 2026-10-07** (`lib/email/sending-cap.ts`), in `sendMerchantMail` after suppression.
  Rolling 24 hours, counted from `email_deliveries`: **trial** (no paying subscription) 100,
  **new** (paying, < 30 days) 1,000, **established** none — and **probation** at 100 for *any*
  account whose last 30 days crossed AWS's review rates (5% bounces, 0.1% complaints, ≥50 sends),
  because reputation outranks tenure. "Established" is payment plus age plus a clean record, not
  age alone: an account that never paid is still one email address of investment. **Nothing is
  exempt, receipts included** — with free products, "receipt" means any address typed into a
  checkout. A capped send is recorded as `capped` and reaches the order timeline.
- **Scraping:** storefronts are *meant* to be crawled by agents, so the control is rate limiting and
  bot identification, never blocking. Blocking crawlers would defeat the product. ✅ The storefront
  throttle above is the rate limit. It keys on the **address, not the user agent**: a budget keyed
  on `GPTBot` could be spent by anyone claiming to be it, which turns a spoofer into a way to block
  the real crawler. Identification is used for what it is good for — the `429` body points agents
  at `llms.txt` and `/api/search`, which answer most questions without crawling.

### Team & launch scope — G10

**Two people: one frontend, one backend (the owner).**

**Phases A–F in full are roughly 9–14 months at this size.** That is a long time without revenue, so
the phase list should not be read as a launch checklist. Define a smaller commercial launch and
sequence the rest behind it.

**The contract-first work already done pays off here.** `docs/API.md` specifies every endpoint, so
frontend and backend can run in parallel from day one instead of the frontend waiting on the
backend. That is the single biggest reason a two-person team can move faster than the phase list
implies.

#### Launch scope — "can a merchant sell and can Markii charge?"

| In | Out (deferred past launch) |
|---|---|
| **A** — auth, orgs, staff, roles | **D** — the site builder (biggest single chunk) |
| **B** — plans, billing, metering, threshold fees | ~~**E** — Channels, Test Lab, full analytics funnel~~ (built 2026-12-28, D159) |
| **C** — variants, inventory, cart, checkout, customers, discounts, tax, orders, **digital delivery** | **F** — Chargeback Assist, Agent Ops chat |
| A handful of **polished themes** on the existing storefront renderer | Native campaigns (already D27) |
| **Rule-based readiness score** — the differentiator, cheap to build | |

Roughly **4–6 months** rather than 9–14.

**Deferring the builder is the significant call.** It is the headline feature and mostly frontend
work — but for the D5 beachhead, a creator selling digital products needs a good-looking store far
more than a drag-and-drop canvas. Three or four strong themes cover that, and deferring frees the
frontend engineer for the dashboard surface area that A/B/C actually require. Ship the builder once
there is revenue, and let the action registry (§22) land with it as planned.

**Keep the rule-based readiness score in launch scope** even though it is Phase E. It is cheap
(deterministic rules over catalog data, no inference), and without it Markii launches as a cheaper
Squarespace with no visible differentiator.

#### Work split

| Backend (owner) | Frontend |
|---|---|
| Supabase migration · auth & orgs · billing, metering, threshold engine · commerce core endpoints · Stripe Connect & Tax · SES/Resend · digital delivery | Dashboard screens for A/B/C · checkout UI · storefront themes · billing & threshold meter UI · readiness UI · settings |

**Sequencing risk to manage:** the frontend will outrun the backend early, because screens are
faster to build than payment infrastructure. Absorb the slack with **theme and storefront polish**,
which depends on no API. Conversely, do not let the frontend build against endpoints that do not
exist yet without the contract being agreed first — that is what `docs/API.md` is for, and the
"no mock data" rule keeps the gap visible rather than papered over.

**Re-scope trigger:** if the frontend engineer becomes unavailable, cut to A + B + C with one theme
and no readiness UI. That is still a sellable product; the builder and AI layer are not.

---

## Media gates — G5 (decided: gate per plan)

Wix gates storage (50 GB / 100 GB / unlimited); Markii adopts the same model. **But storage is not
the expensive part — egress is**, and Wix does not gate it explicitly. At Supabase rates,
**$0.125/GB stored versus $0.09/GB delivered**, a single 2 GB course video downloaded 100 times
costs **$18 in bandwidth** — more than a Growth subscription — while sitting in 2 GB of storage
costing $0.25. Gate both, or the gate does nothing.

This matters more than it would otherwise because the **D5 beachhead sells files for a living**.

### Quotas — ✅ enforced 2026-10-07 (storage); reported (delivery)

These numbers are the plan table in `docs/PRICING.md` §3, signed off with the plan prices on
2026-08-10; this heading said "needs sign-off" until 2026-10-07. **Storage is enforced at upload**
(`409 QUOTA_EXCEEDED`; stored files keep serving). **Delivery is reported only and the overage
below is not charged**, for either half: storage cannot go over except by downgrade, and the
delivery meter counts bytes *authorised* rather than delivered, which `docs/API.md` §18.8 rules off
a merchant's invoice. Billing delivery overage needs a delivered-bytes measurement first.

| | Starter | Growth | Scale |
|---|---|---|---|
| Media storage | **10 GB** | **50 GB** | **250 GB** |
| Monthly delivery (egress) | **50 GB** | **250 GB** | **1 TB** |
| Storage overage | $0.20/GB | $0.20/GB | $0.20/GB |
| Delivery overage | $0.12/GB | $0.12/GB | $0.12/GB |

Overage carries a modest markup over Supabase's $0.125/$0.09 — enough to cover the cost of heavy
users without becoming a profit centre, consistent with never marking up pass-through costs.

**Honest caveat:** these quotas rely on average consumption, not worst case. A Starter merchant
using every gigabyte would cost ~$5.75/mo against $19 revenue (30%); a Growth merchant at full
quota would cost ~$28 against $49 (57%). That is how all hosting economics work, but it must be
**stated rather than assumed** — and revisited once real usage data exists, because a digital-goods
beachhead skews consumption upward.

### Two architectural requirements that follow

1. **Serve large files with signed URLs directly from storage (Vercel Blob since D62) — never proxied through a
   Next.js route.** Proxying pays bandwidth *twice* (Vercel egress **and** Supabase egress) and
   risks function timeouts on large downloads. Signed, expiring URLs also give download-limit
   enforcement for digital delivery for free.
2. **Do not host video.** Course creators will try. Video is the single worst bandwidth profile and
   would break the model quickly. Offer **embed integrations** (Mux, Vimeo, YouTube) instead, so
   video bandwidth sits on a provider built for it. If the beachhead turns out to be video-heavy,
   that is a signal for a dedicated Creator add-on with bandwidth included — not for silently
   absorbing the cost.

**Enforcement:** meter storage and egress per org, surface usage against quota in billing
(alongside the threshold meter), warn at 80%, and never hard-cut a live storefront — throttle or
bill overage instead. Taking a merchant's product downloads offline over a quota is the same
churn mistake as suspending a store during dunning.

---

## Marketing email — D27

"Everything Shopify does except fulfillment" puts campaigns in scope. Here is what Shopify actually
does, and why Markii should not copy it directly.

### Shopify Email — [1P] shopify.com/email + help.shopify.com, 2026-07-29

| | |
|---|---|
| Included | **10,000 emails/month, free, on every plan** |
| Overage | **$1.00 / 1,000** → $0.65 above 300k → $0.55 above 750k |
| Counting | Per **unique recipient** (one send to 800 subscribers = 800) |
| Always free | **Abandoned-checkout automations** — never count toward the allowance |
| Features | Drag-and-drop editor; templates auto-pull store branding, products, prices; automation workflows (triggers, conditions, wait steps); segmentation from customer lists; open/sales/conversion analytics; SMS priced separately |

### Why Markii cannot copy the free tier

10,000 emails costs **~$9/mo at Resend rates** — roughly **47% of a $19 Starter's revenue**.

Shopify affords it because their real income is **2.9% + 30¢ on every order**; email is a
loss-leader funded by payment-processing margin. Markii has deliberately given that up (0% platform
fee, merchant's own Stripe, D4). **The generosity is downstream of the revenue model, and Markii's
revenue model is different.**

> Generalize this: anywhere an incumbent gives something away free, check whether processing margin
> is paying for it. Markii cannot match those giveaways and should not try — it competes on the
> processing economics itself.

### The build is also larger than it looks

Matching Shopify means a segmentation engine, a workflow builder (triggers/conditions/waits), a
template editor, campaign analytics, unsubscribe and consent management, and suppression handling.
That is a product on the order of the site builder. Resend provides sending, not any of that — and
its marketing product is priced per **contact**, a different axis from transactional per-email.

### Operational risk

Marketing email is where sender reputation gets destroyed. One merchant mailing a purchased list
can poison a shared IP pool and take down **everyone's order confirmations**. Shopify has the scale
for dedicated IPs and abuse tooling; Markii will not, initially. This is the strongest argument for
not shipping native campaigns early (see G1 deliverability, G12 abuse).

### Recommendation — three stages

1. **Launch (Phase C): transactional only.** Order confirmations, shipping, refunds, account mail.
   **Include abandoned-cart free**, as Shopify does — it is low volume, the highest-ROI automation,
   and it drives merchant success, which drives retention.
2. **Post-launch: integrate, don't build.** Klaviyo, Omnisend, and Mailchimp are what serious
   merchants already use. Expose them as **Channels** (`docs/API.md` §10) with customer and event
   sync — the architecture already exists, the marginal cost is near zero, and merchants keep the
   tool they know. This is the honest answer to "does Markii do email marketing?"
3. **Later: native campaigns as a paid add-on**, only if demand justifies the build. Price at
   pass-through plus margin with a small included allowance scaled by plan — never a 10,000-email
   free tier.

### Two details worth stealing

- **Abandoned-cart free and uncounted.** Cheap, high-value, and it signals the platform wants the
  merchant to succeed.
- **Templates that auto-pull store branding, products, and prices.** For Markii this must reuse the
  **builder's node model** (`docs/BUILDER.md`) rather than becoming a second template system — same
  blocks, same theme tokens, email-safe render target. Confirms the open question in §G1.

---

## Data architecture — D6 in full

**The question:** is Neon right for a globally distributed platform?

**Short answer:** Neon is fine as the system of record. Global latency is a *caching* problem, not a
database problem — and Markii currently has one specific hot path that makes it look like a
database problem.

### The actual hot path

[`proxy.ts:31`](../proxy.ts#L31) runs on **every request to a custom domain** and issues a blocking
SQL query to resolve host → site slug, before any rendering. On a single-primary Postgres, a shopper
in Singapore pays a trans-Pacific round trip *before the page starts rendering*. This is the single
worst latency offender in the system and it is fixable without changing databases.

**Fix:** move host→slug resolution into an edge-replicated store — Vercel Edge Config (built for
exactly this: tiny, read-heavy, globally replicated config) or a global KV. Write on domain
connect/disconnect; read at the edge in single-digit milliseconds. Postgres stops being on the
request path entirely.

### What actually needs global low latency

| Workload | Latency sensitivity | Answer |
|---|---|---|
| Storefront product/collection/content pages | High — SEO, agents, shoppers | **ISR/PPR + cache tags**, invalidated on publish / price / stock change. Served from CDN edge; DB rarely on the path |
| Host → site resolution | Highest (blocks everything) | Edge Config / KV, as above |
| Cart mutations | Medium | Edge KV or signed cookie, revalidated server-side at checkout |
| Checkout, inventory, orders | Low latency need, **high consistency need** | Primary Postgres. An extra 150 ms at checkout is acceptable; a double-sold item is not |
| Dashboard | Low — merchant sits in one region | Primary Postgres |

Once product pages are cached and host resolution is at the edge, the database is on the critical
path only for cache misses, carts, checkout, and the dashboard — none of which need a globally
distributed write layer.

### Recommendation

1. **Keep Postgres (Neon) as the system of record.** Strong consistency for money, inventory, and
   orders is worth more than globally distributed writes. Commerce is read-heavy and cacheable.
2. **Fix the proxy lookup first** — biggest latency win available, small change.
3. **Cache storefront pages aggressively** with tag-based invalidation on publish/price/stock.
4. **Add read replicas** in 1–2 additional regions only if measurement shows cache-miss reads
   hurting. Measure before adding.
5. **Verify two Neon specifics** against current documentation rather than assumption — this
   register should not encode stale product knowledge:
   - **Scale-to-zero / cold starts.** A cold compute start on a storefront cache miss would be very
     visible. Confirm the plan keeps compute warm.
   - **Current read-replica and multi-region capabilities**, and connection behavior under load.
6. **Revisit only if** a genuine multi-region *write* requirement appears — most likely driven by
   **data residency (G11)**, not latency. If EU data must stay in the EU, the answer is probably
   region-partitioned databases with org-level routing, not a globally replicated single cluster.
   That is a significantly larger project and should be scoped separately.

### Is Supabase cheaper? — **Yes, materially. Recommend switching now.**

Costed 2026-07-29 from both vendors' own pricing pages. Comparing equivalent compute
(~2 cores / 8 GB):

| | **Neon** | **Supabase** |
|---|---|---|
| Compute (2 core / 8 GB, always-on) | Scale: **$324/mo** · Launch: **$155/mo** | Pro $25 + Large $110 − $10 credit = **$125/mo** |
| Storage | **$0.35**/GB-mo | **$0.125**/GB-mo *(2.8× cheaper)* |
| Egress | Not separately published — verify | 250 GB incl., then $0.09/GB |
| **Auth** | Neon Auth (pricing to confirm) | **100,000 MAU included**, then $0.00325/MAU |
| **File storage** | ✗ — needs Vercel Blob | **S3-compatible Storage included** |

**Roughly 2.6× cheaper than Neon Scale on compute, and ~2.8× on storage** — but the bigger win is
consolidation. Supabase absorbs **two other line items**: auth (reversing D3's dependency) and file
storage, which is exactly the **uncosted Vercel Blob line** that D2 flagged as the most plausible way
the margin model breaks. One vendor, one bill, three costs.

**What Neon gives up that is genuinely useful:**

- **Database branching** — excellent with Vercel preview deployments. Real workflow loss.
- **Scale-to-zero and autoscaling** — valuable for spiky or idle workloads, but a shared
  multi-tenant database is always-on by nature, so this advantage mostly does not apply here.
- **No base fee** on Launch.

**Migration cost is near zero today and rises steeply.** The schema is small, there is no production
data, and Drizzle supports both (swap `@neondatabase/serverless` / `neon-http` for `postgres-js` or
`pg`). This is a few hours now versus a migration project after Phase A ships. **If it is going to
happen, it should happen before Phase A.**

**This reverses D3.** Neon Auth was chosen partly because users live in your own Postgres —
Supabase Auth offers the same property with a more mature product (better docs, MFA, SSO, wide
adoption). The coupling between D3 and D6 was flagged when D3 was decided; this is that coupling
coming due, and it resolves in Supabase's favour.

Two things still to verify, and one caveat:

- The **two-isolated-identity-domains** requirement (staff vs storefront customers, §"Auth — D3"
  item 4) applies equally to Supabase Auth. Still the most likely gap.
- Markii authorizes in the **action registry**, not via Postgres RLS, so Supabase's RLS-centric
  patterns are partly moot — use Supabase Auth for identity, keep authorization in `defineAction`.
- Supabase compute resizing **incurs downtime** per their docs; plan scaling windows.

**✅ Decided: Supabase** (owner, 2026-07-29). Sizing assumptions above still need load testing —
treat the figures as directional, not measured.

### Migration plan — Neon → Supabase

**Do this before Phase A.** The schema is small, there is no production data, and seed data is
regenerable. Cost rises steeply once real merchants exist.

**The schema itself does not change.** Both are Postgres and Drizzle supports each — this is a
driver, connection, and services swap, not a data-model rewrite.

| # | Task | Files |
|---|---|---|
| 1 | Swap driver: `@neondatabase/serverless` → `postgres` (postgres.js); `drizzle-orm/neon-http` → `drizzle-orm/postgres-js` | `lib/db/index.ts`, `package.json` |
| 2 | Connection strings: **transaction-mode pooler (6543)** for app queries, **session mode (5432)** for migrations — a pooled connection cannot run DDL | `lib/db/index.ts`, `drizzle.config.ts` |
| 3 | **Fix, don't port, the proxy lookup.** [`proxy.ts:31`](../proxy.ts#L31) queries the DB on every custom-domain request. Replace with Edge Config / KV — the biggest latency win available (see above) | `proxy.ts` |
| 4 | Update seed script connection | `scripts/seed.ts` |
| 5 | Env: `DATABASE_URL` → Supabase pooled URL; add `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | `.env.example`, Vercel env |
| 6 | Move migrations to `drizzle-kit generate` + reviewed SQL. **`db:push` stops being safe** once merchants exist | `drizzle.config.ts`, `package.json` scripts |
| 7 | **Auth → Supabase Auth** (D3 reversal). Verify the six requirements in §"Auth — D3" against Supabase instead of Neon Auth | Phase A work |
| 8 | **Amended by D62 (2026-12-24): files are on Vercel Blob.** **Uploads → Supabase Storage** (replaces Vercel Blob). The FE treats upload `url` as opaque (`docs/API.md` §4), so **no frontend change is required** — that rule pays off here | `app/api/uploads/`, `docs/API.md` §4 |
| 9 | Configure SMTP for Supabase Auth emails (confirmation, reset) — points at the email provider below | Supabase dashboard |
| 10 | Regenerate seed data; drop the Neon project | — |

**⚠️ Security decision that comes with Supabase: Row Level Security.**

Markii authorizes in the **action registry** (`docs/API.md` §22), not via RLS. Supabase's client
libraries assume RLS because they are designed for direct browser→database access. Markii's
frontend calls `/api/*` only, so the server uses the **service-role key**. Therefore:

- The **service-role key must never reach the browser** — it bypasses RLS entirely. Server-side
  only, never in a `NEXT_PUBLIC_*` variable.
- **Enable RLS on every table anyway**, with deny-by-default policies. It costs nothing and means a
  leaked anon key exposes nothing. Defence in depth, not a substitute for the action registry.
- Do not drift into RLS-based authorization — two authorization systems that disagree is worse than
  either alone. Identity from Supabase Auth; **authorization stays in `defineAction`**.

**What is lost:** Neon's database branching, which was genuinely useful with Vercel preview
deployments. Supabase branching exists but differs — evaluate it during migration and, if it falls
short, use a shared staging project for previews.

### Other alternatives, for completeness

**CockroachDB / Aurora DSQL** — Postgres-wire distributed SQL, true multi-region, at the cost of
write latency, price, and operational complexity. **PlanetScale** — mature horizontal scaling but
MySQL, so the Drizzle schema would be rewritten and Postgres features lost. Turso/D1-style edge
SQLite is a poor fit for transactional commerce needing strong consistency.

None of these fix the proxy lookup, and all are more work than caching. **Do the caching first,
then measure** — that guidance holds regardless of which Postgres vendor wins.

---

## Resolved

*(Record decisions here as they're made: ID, date, decision, and which docs were updated.)*

| ID | Date | Decision | Docs updated |
|---|---|---|---|
| G1 (partial) | 2026-07-29 | **Resend** as the transactional email provider. Sending-identity, deliverability, and consent-separation sub-decisions remain open — see §"Email — G1 in full" | `docs/DECISIONS.md`, `docs/PLAN.md` §4 |
| D3 | 2026-07-29 | **Supabase Auth** (superseded Neon Auth via D6). Six verifications open before Phase A locks — see §"Auth — D3" | `docs/DECISIONS.md`, `docs/PLAN.md` §4, `docs/API.md` §16 |
| D6 | 2026-07-29 | **Supabase** replaces Neon — database, auth, and file storage. ~2.6× cheaper compute, absorbs two other line items. Migration before Phase A; schema unchanged | `docs/DECISIONS.md` §"Data architecture", `docs/PLAN.md` §4, `CLAUDE.md`, `README.md` |
| G1 (provider) | 2026-07-29 | **Two providers, split by whose mail it is: AWS SES** for everything sent on merchants' behalf (orders, digital delivery, shopper mail); **Resend** for Markii's own platform mail only (contact form, support, staff auth, billing). Resend never sends merchant mail — so Pro at $20/mo suffices, not Scale. Makes reputation isolation structural | `docs/DECISIONS.md` §"Email", `docs/PLAN.md` §4, `CLAUDE.md` |
| D1 | 2026-07-29 | **Pricing accepted as proposed** — $15/$39/$99 annual, $19/$49/$129 monthly, thresholds $150k/$750k/$3M, rates 0.5/0.4/0.3%, unlimited seats, 0% digital | `docs/PRICING.md` §3 (already reflects it) |
| D2 | 2026-07-29 | **Margin check passed** — ~87% gross margin at 1,000 merchants, ~69% at 100. D1 holds. Watch items: Blob costs (G5), fair-use bandwidth, support cost (G4) | `docs/DECISIONS.md` §"Unit economics" |
| D4 | 2026-07-29 | **Connect Standard.** Express optional later, unpenalized. Direct API keys dropped (self-hosters bring their own everything). **No platform-negotiated rates** — no leverage, inverts liability, zero upside at 0% platform fee | `docs/DECISIONS.md` §D4, `docs/PLAN.md` §4, `docs/API.md` §8 |
| D26 | 2026-07-29 | **Both** — public source *and* hosted cloud. Largely resolves D15. Self-hosters bring their own infra/payments/DB/auth/email | `docs/DECISIONS.md` §"Distribution" |
| D26-licence | 2026-07-29 | **FSL-1.1-ALv2** — permits self-hosting and contribution, blocks resale-as-a-service, converts to Apache 2.0 after 2 years. Ship with CLA + TRADEMARK.md. **Counsel review before launch** | `docs/DECISIONS.md` §"Distribution" |
| D5 | 2026-07-29 | **Beachhead: creators & digital-goods / membership sellers** (assistant call — owner may override). Fulfillment exclusion becomes irrelevant; Squarespace charges 5% where Markii charges 0%. Adds digital-delivery features to Phase C | `docs/DECISIONS.md` §"Beachhead" |
| G1 (identity) | 2026-07-29 | **Merchant mail sends from the merchant's own verified domain.** Test mode may use Markii's domain; **a verified domain is required to go live**. Shopper auth mail routes through Supabase's **Send Email Hook** → SES, with the sender chosen per merchant from user metadata. ~~Shoppers live in a separate Supabase project~~ — **superseded by D32** | `docs/DECISIONS.md` §"Email", `docs/PLAN.md` §4 |
| D32 | 2026-07-31 | **One Supabase project for staff and shoppers**, reversing G1-identity's split. The single-from-address argument was overstated (the Send Email Hook already solves it); joinable `auth.users` and a smaller operational surface win. Three binding mitigations: membership-lookup authorization, host-only cookies, explicit `user_kind`. Does not bind until §18.3 ships | `docs/DECISIONS.md` §"Identity isolation — D32", §D30, `CLAUDE.md`, `docs/API.md` §16/§18.3, `docs/PLAN.md` |
| G5 | 2026-07-29 | **Media gated per plan — storage *and* egress** (10/50/250 GB stored; 50/250 GB/1 TB delivered), overage $0.20 / $0.12 per GB. Signed URLs direct from storage; **no video hosting** — embeds instead | `docs/DECISIONS.md` §G5, `docs/PRICING.md` §3 |
| D27 | 2026-07-29 | **No native campaigns at launch** — integrate Klaviyo/Omnisend/Mailchimp as Channels; abandoned cart free and uncounted; native campaigns a later paid add-on | `docs/DECISIONS.md` §D27, `docs/PLAN.md` §3 |
| G2 | 2026-07-29 | **Launch US, CA, UK, AU.** EU deferred until Stripe Tax handles VAT OSS — digital goods make EU VAT non-trivial. One currency per store | `docs/DECISIONS.md` §"Remaining gaps" |
| G3 | 2026-07-29 | **Stripe Tax on Markii's own subscriptions from day one**; register as nexus thresholds are crossed | " |
| G4 | 2026-07-29 | **Human escalation on all tiers.** First response 2 business days / 1 business day / 8 business hours. Targets, not SLAs. Route by severity, not plan | " |
| G6 | 2026-07-29 | **Postgres full-text search**, no separate vendor. Also exposed to agents via `agent.md` | " |
| G7 | 2026-07-29 | **Cookieless server-side analytics — no consent banner needed for Markii's own measurement.** Consent-banner builder block gates merchant-added third-party trackers | " |
| G8 | 2026-07-29 | **No published SLA at launch.** Status page, Supabase PITR, internal RTO/RPO. Contractual SLA only with a later enterprise tier | " |
| G9 | 2026-07-29 | **markii.shop.** Trademark deferred. `.dev` forces HTTPS everywhere; consider a separate consumer-facing domain for storefront subdomains; `markii.shop` literals in 5 code files need replacing with `ROOT_DOMAIN` | " |
| G11 | 2026-07-29 | **Data residency deferred** — US region at launch, EU only on contractual demand, as its own project | " |
| G12 | 2026-07-29 | Per-org API rate limits, storefront fair-use throttling, signup verification + limits, **SES sending caps for new merchants**, and rate-limiting (never blocking) for crawlers | " |
| D28 | 2026-07-29 | **POS / in-person retail: deliberate no.** Not a deferral — do not design the data model or roadmap around it. Revisit only if the market forces it, and not soon | `docs/PLAN.md` §3 |
| G9 (revised) | 2026-07-29 | Domain is **markii.shop** — serves platform *and* storefront subdomains, so no second domain is needed | `docs/DECISIONS.md` §G9, all docs |
| G2 (revised) | 2026-07-29 | **EU is a fast follow, not a deferral.** Merchant is seller of record (Connect Standard) so Markii is not the taxpayer; Stripe Tax covers rates, location evidence, VAT ID validation, reverse charge, and OSS monitoring. Real costs are support load and a legal check on deemed-supplier status | `docs/DECISIONS.md` §G2, `docs/PLAN.md` §3 |
| G10 | 2026-07-29 | **Two people (1 FE, 1 BE).** Launch scope cut to **A + B + C + themes + rule-based readiness** (~4–6 months); builder, Channels/Test Lab, and add-ons deferred past launch | `docs/DECISIONS.md` §G10, `docs/PLAN.md` §7 |
| D29 | 2026-07-30 | **Launch storefront themes on the fixed renderer** via Site.`themeId` (`studio` \| `atlas` \| `noir` \| `bloom`, default `studio`). Distinct from Phase D `/api/themes` builder tokens. Preview payloads accept the same field. | `docs/API.md` §Entities/§2, `docs/FRONTEND.md` step 1 |
| D30 | 2026-07-30 | **Auth mutations are server-side only.** Sign-in/up/out/reset run in `/api/auth/*` route handlers via `createServerClient`; cookies are set server-side with `httpOnly`. No `createBrowserClient` in the dashboard. Resolves the ambiguity in D3 item 1 that produced a browser-client sign-in — see §"Session transport — D30" | `docs/DECISIONS.md` §"Session transport", `docs/API.md` §16, `docs/BACKEND.md` §Phase A, `docs/FRONTEND.md`, `CLAUDE.md` |
| D31 | 2026-07-30 | **Minor-unit formatters derive their exponent from the currency**, never assume 2 decimals. `Organization.currency` (§16) is merchant-set, so JPY/KRW would render 100× wrong under a hardcoded `/100`. Applies to all new `Minor` fields; legacy `Cents` fields in §1–8 stay USD-shaped | `docs/API.md` §Conventions, `docs/FRONTEND.md` §Known gaps |
| D34 | 2026-08-03 | **Storefront shopper login shipped as the prerequisite for membership gating** (owner chose it over gating downloads only). The two blockers the docs named — no Phase D content model, no Phase B recurring billing — were not the binding one: there was **no shopper identity at all**, so gating would have enforced nothing. Now live: `/_sites/:site/api/auth/*`, a no-JavaScript `/account` page, `user_kind: "customer"` in `app_metadata`, staff refused at storefront sign-in, and authorization resolving through the per-store `customers` row. **Membership status is derived, never stored** — nothing schedules jobs, so a stored status would outlive its expiry. Memberships do **not** auto-renew | `docs/API.md` §18.9/§18.3, `docs/BACKEND.md` §4, `CLAUDE.md` |
| D45 | 2026-09-04 | **One free month per merchant account, no card, then the storefront stops** (owner). Every organization gets a calendar month from signup; when it lapses with nothing bought the stores stop serving and stop accepting orders, and subscribing reinstates everything immediately. **This ends an accidental free tier**: `organizations.plan_id` defaults to `starter` and `entitlementsFor` reads it directly, so until now an org that never subscribed kept full Starter entitlements — one storefront, a $1,000 threshold — forever, and `FLOOR_PLAN` quietly meant "free". **Standing is derived per request, never stored** (`lib/billing/standing.ts`): nothing in this codebase runs on a clock that could flip a stored flag at the moment a trial lapses, so a stored status would keep a store online long after it ran out — the same reasoning as membership status in D34. **The trial has no Stripe object behind it**, because signup takes no card and so there is nothing for Stripe to schedule; `free_trial_ends_at` is therefore a new column and deliberately **not** `trial_ends_at`, which mirrors Stripe and is overwritten by every `customer.subscription.*` webhook. **Enforcement is one check in `invokeAction`**, which §22 rule 1 makes the only mutation path, so it covers UI, HTTP API, agents and MCP at once; `billing.*` is exempt or the merchant would be locked out of the only door, and **reads are never gated** — holding a store is a commercial measure and must not look like holding their data hostage. Answers **402 `TRIAL_ENDED`**, not 403: permissions are fine and a second factor cannot help. **Warning is separate from enforcement** — the daily cron only mails, so if it never runs a merchant loses a warning rather than their store. **A halted store stops earning, not just selling** (owner, same day): membership **renewals** are refused and **digital downloads** are paused, alongside new checkouts. Both gate on `siteHalted`, which merges the billing hold with the merchant's own `paused` status — so a merchant who pauses their own store stops renewing too. **The charge is stopped before it happens** (owner, same day — this closed the cost first accepted here). `invoice.created` on the connected account is the pre-charge hook: Stripe drafts a subscription invoice about an hour before finalising it, and that is the only moment a payment can be prevented rather than regretted. A halted store's member subscriptions are put into `pause_collection[behavior]=void`, so **no invoice is ever charged**. `void` rather than `keep_as_draft` so a merchant returning after three months does not have Stripe hand their members three back-dated invoices at once. **Pause, never cancel:** cancelling is irreversible for the merchant — they would not get their subscribers back — so Markii must not destroy a book of recurring revenue over a lapsed trial. `syncMembershipCollection` reconciles in both directions from one idempotent pass, called when the merchant's own plan changes and when they pause or un-pause a store. The `invoice.paid` refusal stays as the **fallback** for anything that slips the window: it still declines to extend, records why in `stripe_webhook_events`, and does not meter — Markii will not recognise revenue against a threshold for access it refused. Downloads answer **409, not 404** — the grant, its remaining count and its expiry are untouched and the link works again when the store does. **Accepted cost:** a merchant who ignores both the banner and the email finds their storefront dark, and shoppers see "temporarily unavailable" with no reason given — the reason is Markii's business with the merchant, not something to publish to their customers | `docs/PRICING.md`, `lib/billing/standing.ts`, `drizzle/0035_free_trial.sql`, `CLAUDE.md` |
| D44 | 2026-08-16 | **Customer mail sends from the storefront's Markii address when the merchant has no verified domain** (owner) — amending G1, which previously refused it. Applies to *all* merchant mail, not just account mail: order confirmations, shipping and refund notices, and digital delivery. **The argument is not competitor parity** — `docs/COMPETITORS.md` records nothing about competitors' transactional email, so that claim was not available to lean on. It is that a store which takes an order and sends **nothing** is broken: the buyer has paid and heard silence, and for a digital product the missing email *is* the product, since the download link never arrives. Silence is a worse failure than an unbranded sender. **What G1 still forbids is unchanged**: never bare `markii.shop`, never Resend for merchant mail — the fallback is `{slug}.{ROOT_DOMAIN}`, per storefront, still SES. **The cost, accepted knowingly:** those bounces land on Markii's shared SES reputation, and SES suspends account-wide, so one merchant's bad list can still cost every merchant their receipts — which is why suppression (§24) and the `UNVERIFIED_SENDING_DOMAIN` finding both stay loud, and why D43 keeps *campaigns* off this path entirely. Verified domains always win when present | `docs/API.md` §24/§9, `lib/email/index.ts`, `CLAUDE.md` |
| D43 | 2026-08-15 | **Merchant email marketing campaigns are a delayed feature — do not build** (owner). Sharpens D27 from "not at launch" into an explicit deferral of the same kind as D33: nothing in broadcast sending, list management, segmentation, or campaign analytics is to be built, and **no schema is to anticipate it**. Transactional merchant mail (§24) is unaffected and stays on SES from the merchant's own verified domain; ESP integration as a Channel remains the answer for merchants who need campaigns today. Four prerequisites are recorded so the deferral is reversible without re-deriving them: a **consent/subscription model** (`customers` records no marketing opt-in, and CAN-SPAM/GDPR make sending without one a legal exposure, not a bug), **per-campaign unsubscribe with `List-Unsubscribe`** (a suppression list keyed to transactional bounces is not an opt-out register), a **scheduler** (nothing here runs jobs except the billing cron — D41), and **reputation isolation**, which is the sharp one: SES suspends on account-wide bounce and complaint rates, so one merchant blasting a stale list can take down **every** merchant's order confirmations. Campaign sending therefore cannot share the transactional path without dedicated IPs or per-merchant sub-accounts | `docs/API.md` §24, `docs/PLAN.md`, `CLAUDE.md` |
| D33 | 2026-08-03 | **Gift cards deferred until further notice** (owner). Not a scope cut with a date — nothing in §18.5 is to be built, and no schema is to anticipate them. Three prerequisites are recorded so the deferral is reversible without re-deriving them: **split tender** (`provider` is a single enum on `checkout_sessions` and `orders`), a **stored-value ledger** (append-only, like inventory — a balance is not a discount rule), and a **`netSalesMinor` term** (`lib/commerce/orders.ts` has none, so a gift card sold as a product line double-bills and one redeemed as a discount under-bills). Issuance mints value, so it is `riskTier: "high"` when it happens. Expiry/escheatment needs counsel across all four G2 markets **before** any schema | `docs/API.md` §18.5, `docs/PRICING.md` §4.1, `CLAUDE.md`, `docs/BACKEND.md` §4 |
| D45 | 2026-08-17 | **Stripe Tax runs on the *merchant's* connected account, never Markii's** (§18.6, G3's merchant-side counterpart). The merchant is the seller of record under Connect Standard (G2), so their registrations decide what is owed, their account is billed per calculation, and the transactions backing their filings land in their reports — a calculation on the platform account would answer with **Markii's** tax position and present it to a shopper as their own. Three consequences are load-bearing. **(1) A calculation is a quote; a transaction is the filing record**, created only after payment succeeds — at quote time it reports tax on every abandoned basket, and skipped entirely it leaves a merchant charging tax correctly with nothing to file, unreconstructable because calculations expire in 90 days. Refunds reverse it. Both post-payment calls are **post-commit and cannot fail a transaction**: a settled checkout must not error over a reporting call, so the residual risk runs toward a findable gap (`orders.tax_transaction_id` / `refunds.tax_reversal_id` null) rather than a fabricated success. **(2) Calculations are cached per cart**, because Stripe bills the merchant per calculation and cart pricing runs on every render — and **per cart, never per store**, since a calculation converts into exactly one transaction and a shared id silently drops the second sale from the report. **(3) Recurring memberships are taxed by Stripe or not sold**: nothing here runs on a clock, so there is no moment months out at which Markii could tax a renewal, and a `manual`-rate store is refused with `409` rather than selling a membership taxed once and silently never again — a **behaviour change**; before this they were untaxed on every store. `activeRegistrations: 0` is surfaced separately from activation because Stripe Tax with no registration calculates a legitimate zero everywhere, so the store looks configured and collects nothing until filing time | `docs/API.md` §18.6, `lib/payments/stripe-tax.ts`, `lib/commerce/tax.ts`, `CLAUDE.md`, `docs/FRONTEND.md` |
| D46 | 2026-08-17 | **Reversed by D60 (2026-12-23).** **`variants.taxable: false` stays honoured on Stripe Tax only — the manual path keeps ignoring it** (owner, asked and answered). Not an oversight and not a deferral with a date: the manual engine is *structurally* incapable of per-line tax, because one rate over one base has nowhere to express an exemption. Honouring the flag there would fix the narrow case where exempt items are at exactly 0% while leaving the common one — two different non-zero rates, clothing against food — just as wrong, and would make the manual path **look** more capable than it is. A merchant who needs per-item tax treatment has by definition outgrown a single flat rate, and moving them to Stripe Tax is the answer the variant editor already gives them at the point they set the flag. **The disclosure is what makes this acceptable**, and it is provider-specific copy in `components/dashboard/variant-editor.tsx`, not a footnote — if that copy is ever removed, this decision has to be revisited, because an undisclosed mismatch between a merchant's setting and what a shopper is charged is a different thing entirely. Pinned by `tests/integration/pricing.test.ts` (\"taxes a non-taxable variant under manual rates, deliberately\"): the obvious \"fix\" cuts collected tax by 83% on a mixed basket, silently, on every live manual-rate store | `docs/API.md` §18.6, `lib/commerce/pricing.ts`, `components/dashboard/variant-editor.tsx`, `CLAUDE.md` |
| D47 | 2026-10-15 | **Merchant agents start now, as a free beta, beginning with a Catalog agent** (owner, asked and answered). **This reverses "Agent Ops ships last"** (`docs/AGENT-OPS.md`, `docs/PLAN.md` Phase F) — the owner's own earlier instruction, now overridden by the owner. Four calls, each chosen over the alternatives offered: **(1) a chat assistant** in the dashboard, not a background job runner; **(2) a family of separate agents** — Catalog first, Inventory, Pricing and Orders later — each with its own tools and instructions, sharing one chat surface, proposal flow, audit trail and cap; **(3) free in beta with a per-org monthly token cap** (1M tokens, `AGENT_BETA_MONTHLY_TOKENS`) rather than the $29 Agent Ops add-on, whose price was never signed off — D2 is why a free feature still needs a ceiling; **(4) proposals for product edits** — fields, variants, collections, stock, prices included — never execution. **The guarantee that an agent only proposes is the registry's, not the agent's**: `invokeAction` refuses any non-dry-run `agent` actor at any tier (`HUMAN_APPROVAL_REQUIRED`), added after a falsification showed the guarantee otherwise rested on one `dryRun: true` argument. Approval re-runs the dry run **as the approving person** and refuses as `stale` if the diff moved; it then invokes as that person, so the audit row names them and the agent appears nowhere in `action_invocations`. **Its reads deviate from §21 rule 1** ("agent tools call `/api/*`, never `lib/db`"), deliberately: they query with the routes' own tenancy helpers, narrowed further to `staff.storeIds`, because the dashboard's response shapes are paid for in tokens on every turn — the rule is amended to say writes go through the registry and reads use the asker's reach. **Prerequisite built in the same change:** product editing had never been a registry action — `PATCH /api/products/:id` wrote directly since v1, so no agent could propose a product edit and no product edit was audited or undoable. It now delegates to `catalog.updateProduct` (medium, undoable). Not built: the paid add-on, risk-tier settings, `/api/agent/audit`, and every agent but Catalog | `docs/API.md` §27, `docs/AGENT-OPS.md`, `lib/ops-agents/`, `lib/actions/invoke.ts`, `drizzle/0043_merchant_agents.sql`, `CLAUDE.md` |
| D48 | 2026-10-17 | **A general-purpose assistant joins the merchant agents — dashboard-wide, read-only — with a derived setup checklist behind it** (requested by the backend lead; built by Claude, open to owner review). It answers questions about Markii, walks a first-time merchant through setup, and sends them to the right page or specialist agent; it is not limited to onboarding. **(1) It proposes nothing**, enforced by an empty allowlist fed through the same `proposeTools` as Catalog, held by a unit test. The setup steps it points at are mostly *creates*, and **a proposed create can never be approved**: the dry run advances a Postgres sequence its rollback does not return, so the second dry run at approval records a different `entityId` and `sameDiff` refuses as `stale` every time. That is a property of the proposal flow, not of this agent — no agent can be given a create action until proposals can express "a new row". **(2) Its product knowledge is a curated file, not the model's recollection** (`lib/ops-agents/assistant/help.ts`), every sentence taken from this register and the code. Prices are deliberately absent and reach it only through `get_plans` → `lib/plans.ts`, so a price change cannot leave a stale figure behind; it may not quote competitors at all, because `docs/COMPETITORS.md` claims are dated and the model cannot check them. **(3) The checklist is derived per request from readiness's own `StoreFacts`**, never stored, for D34's and §9's reason — a stored "done" survives the deletion that undid it — and so the checklist and the Health page cannot disagree. **Tax counts as done once a choice is saved, "none" included**: the default charges no tax, and a merchant should reach that on purpose. **(4) Shared allowance**: it draws on the same 1M-token org cap as Catalog rather than a separate one, so adding an agent does not raise the cost ceiling D47 set | `docs/API.md` §27–28, `lib/ops-agents/assistant/`, `lib/setup/`, `docs/FRONTEND.md`, `CLAUDE.md` |
| D49 | 2026-10-22 | **The importer reports what it cannot know instead of inventing it, and refuses currencies whose minor unit is not cents** (requested by the backend lead; built by Claude, open to owner review). Found by reading the import path end to end: every product without a published stock count was staged at **10** (most Shopify imports, since its public feed rarely carries quantities), Shopify prices were **labelled USD** whatever the store sold in, catalogues were **cut off silently** at 250 (Shopify) or 100 (WooCommerce) products, multi-variant products **kept only their first variant**, prices went through float arithmetic, and the first-run wizard re-created imported products by hand with `createProduct`, which **dropped currency, SKU and every variant** on top of that. Now: unknown stock stages at 0 with `stockKnown: false` and a warning; currency is read from the source or the import refuses; paging runs to 1,000 products with a warning past it; Shopify variants land through **one** `catalog.setProductOptions` invocation (new `initialValues` input) so a migration is audited without burying the log; the wizard commits imports through `/api/import/commit`; redirects are followed by hand with every hop re-checked against private space. **The currency refusal exposes a bug that is not the importer's and is left open on purpose**: the legacy `priceCents` field is displayed ÷100 for every currency (`formatPrice`, JSON-LD `offers.price` in `lib/generators.ts`) but passed to checkout and Stripe as the currency's *own* minor unit (`unitPriceOf` in `lib/commerce/pricing.ts`). For two-decimal currencies those agree; for JPY or KRW they differ by 100×, so any zero-decimal product — imported or typed in — shows one price and charges another. D31 called the `Cents` fields "USD-shaped", and checkout never got that memo. **Fixing it is a money change across display, JSON-LD and checkout and deserves its own change and tests**; until then the importer will not create such products. **Follow-up 2026-10-23:** provenance is stored (migration 0044 — `products.import_source*`, `imported_at`, written only by the commit route) and a re-import is recognised by the source's own id; WooCommerce variations are read one request each, capped at 500 per import, all-or-nothing per product; the importer accepts three-letter codes only (USDC passed `importableCurrency` but no product schema, so one row failed a whole preview); the wizard prices hand-added products in the org's currency — except zero-decimal orgs, for the reason above — and stages them at stock 0 instead of an invented 10 | `docs/API.md` §5, `lib/importer.ts`, `drizzle/0044_import_provenance.sql`, `app/api/import/commit/route.ts`, `lib/actions/definitions/catalog.ts`, `components/dashboard/create-website-wizard.tsx` |
| D50 | 2026-10-29 | **The legacy `*Cents` fields mean the currency's own minor unit everywhere — display was moved to match the charge — and x402 takes USD prices only** (requested 2026-10-29 as the open half of D49; built by Claude, open to owner review). D49 found `priceCents` read two ways: displayed ÷100 for every currency (`formatCents`, storefront `formatPrice`, JSON-LD `offers.price`) but charged as the currency's own minor unit (`unitPriceOf`, the x402 challenge, Stripe). **Two fixes were possible and only one changes no charge**: making checkout divide would re-price every non-two-decimal amount on its way to Stripe, while making display read the exponent changes only what a shopper is *shown*, and shows them what they are already charged. The latter was taken. It agrees with variants, whose `priceMinor` was always the currency's own unit, and with D31; the `Cents` name stays because §1–8 is a published contract. Changed: `formatCents` is `formatMinor` under its old name; `formatPrice` and JSON-LD use `decimalMinor`; Google Merchant sync and the finances CSV stop dividing by 100; the product form and the wizard parse typed prices with `parseDecimalToMinor` (refusing more decimals than the currency has, where they used to round); the importer parses into the currency's exponent and accepts any three-letter code, so D49's refusal and the wizard's USD fallback for zero-decimal orgs are gone. **No stored row changed meaning**: at the time every product and organization was USD and every order USD or USDC, all two-decimal. **Found while doing it: x402 had no currency check at all.** `usdcUnits` reads an amount as US cents, so a €19.99 product was quoted 19.99 USDC — wrong for every non-USD store, not only zero-decimal ones, and D49's fix would have made yen importable straight into it (¥1,500 → 15 USDC). x402 now refuses a non-USD price before the challenge (`x402SettlesCurrency`, `409`) and on `checkout/session`, and hides "Buy via agent" for it; USDC payment for USD prices is unchanged. Converting would need an FX source and a decision about who bears the rate, which is not this change. **Residual, stated rather than solved:** Stripe requires three-decimal currencies (KWD, BHD, JOD, OMR, TND) to be charged in multiples of 10 minor units, so a price like 5.125 KWD is refused by Stripe at payment rather than mischarged. Also in this change: migration 0045 makes the D49 re-import check a unique index, so two racing commits of one import cannot duplicate a product | `packages/renderer/src/money.ts`, `lib/generators.ts`, `lib/importer.ts`, `lib/x402.ts`, `lib/payments/index.ts`, `app/%5Fsites/[site]/api/checkout/route.ts`, `components/dashboard/product-form.tsx`, `components/dashboard/create-website-wizard.tsx`, `drizzle/0045_import_source_unique.sql`, `docs/API.md` §5 · §18, `CLAUDE.md` |
| D51 | 2026-10-31 | **The site builder (Phase D) starts now, and its brand agent may edit the draft itself** (owner, asked and answered). **This reverses "deferred past launch — do not start"** for the site builder, as D47 did for Agent Ops. The owner asked for a brand agent that redesigns a storefront with the merchant, chat beside a live preview, nothing reaching shoppers until publish, and chose **(1) the full `docs/BUILDER.md` builder** over a smaller design document or theme-and-copy only, and **(2) agent edits that land in the draft directly** rather than one approval card per change. **(2) amends D47 by exactly one hole:** an action marked `agentExecution: "draft"` may be run for real by an `agent` actor. `defineAction` refuses the flag on anything but a `low`, step-up-free `builder.*` action, and `lib/actions/builder-actions.test.ts` pins the set — the draft edits, never publish (`high`), discard, restore or page deletion. The guarantee moves from "agents never write" to "agents never change what shoppers see": publishing is human-only, every agent edit is audited as the agent on behalf of the person, and every one is undoable. **(3) One writer at a time** (owner, 2026-10-31, on reviewing the plan): while a brand-agent turn runs it holds a lease on the site's design, and every other writer — the merchant in the editor, the HTTP API, an MCP token — is refused `409 AGENT_EDITING` until they Stop the agent or the lease expires. A lease, not a flag, so a crashed turn frees the site; agent writes also check their own session still holds it, so a stopped turn cannot land one more change. **Built in M1:** the document model, block registry, renderer, token system, checks, the `builder.*` actions, storefront rendering with the fixed layout as fallback, and the REST reads. **Built since:** the editor and live preview (M2, 2026-11-01) and the brand agent (M3, 2026-11-02) — Stop is the registry action `builder.stopAgent`, so the stop is audited and the next turn can read it; the agent is told the current draft and every edit made by others since its last turn, from the database, each turn; and templates, global regions and data binding (M4, 2026-11-03), which add four draft actions to the agent's set — customising a template or region, binding, visibility — while resetting one stays human (`deletePage`); and the agent documents from the published design (M5, 2026-11-12) — the sitemap, `llms.txt` and a new `llms-full.txt` list published pages, and a page marked `noindex` is withheld from agents as well as search engines; and custom CSS, HTML and classes (M6, 2026-11-13) — custom code is written by a signed-in person only, enforced on what an edit does rather than on its action's tier, and never served on the cart or account pages. **Owner decision 2026-11-13 — custom JavaScript:** head snippets only (analytics, pixels, verification tags), behind a new `cms.scripts` permission with step-up, never by an agent or token, never on the cart, account or preview; **no scripts inside custom HTML blocks**; and a storefront CSP with per-request nonces shipped with them. The cross-origin write guard in `proxy.ts` is part of the same decision: once a storefront can run merchant script, `SameSite=Lax` stops protecting the dashboard from a sibling subdomain. **Owner decision 2026-11-14 — M7 is built now**, though FRONTEND.md had listed it as deferred past launch that morning: breakpoint editing, multi-select and bulk move, copy/paste, saved blocks (per site, not the agent's) and the accessibility pass | `docs/BUILDER.md`, `docs/API.md` §19, `lib/builder/`, `lib/actions/definitions/builder.ts`, `lib/actions/invoke.ts`, `drizzle/0046_site_builder.sql`, `CLAUDE.md` |
| D52 | 2026-11-19 | **Per-store scoping (`storeIds`) is enforced on every org-scoped read and write, by the tenancy helpers themselves** (owner asked to close the gap, 2026-11-19; built by Claude). Until now `staff.storeIds` and `api_tokens.store_ids` narrowed only the list routes that called `siteScopeForStaff`: **no registry action and no single-item route honoured them**, so a member scoped to store A could read, edit and delete store B's products, orders, discounts, categories and pages, and several lists (discounts, customers, collections, shipping, inventory, overview, finances) showed every store anyway. **Fixed at the choke point rather than per call site**, for the reason `lib/tenancy.ts` already gives: one miss is a leak. `siteScope` and `ownSites` intersect with the caller's stores, carried in `AsyncLocalStorage` (`lib/store-scope.ts`). Two places set it: `orgHandler`, from the auth context, and `invokeAction`, which **re-reads it from the staff or token row** (`resolveStoreScope`, beside the permission resolver), because MCP and agent turns reach the registry without a route around them. A resolver that is not installed reaches no store. **Absent means `all`**: cron, storefront rendering, webhooks and seeds have no staff member behind them, and that default is exactly what every caller had before. Post-commit effects run outside the scope. **Found on the way and fixed with it:** download grants were scoped by asset org only, so a scoped member could revoke another store's buyers' downloads (now scoped through the order); a digital asset with no store stays attachable from any store, but deleting one cuts off buyers everywhere and now needs reach over every store (`403`); `domains.*` checked `sites.orgId` by hand and now uses `ownSites`. **Then, on the owner's instruction to keep it scoped appropriately by role (same day): role says *what*, `storeIds` says *where*, and both bound what a caller can hand out** (`lib/auth/reach.ts`). (a) **Org-wide changes need all-store reach** — every `billing.*`, `payments.*`, `integrations.*` and `email.*` action (`orgWide` on the definition, pinned by module in `lib/auth/reach.test.ts`), the org profile, creating a store, add-ons, and a shared digital-asset upload answer `403 STORE_SCOPED` to a scoped member whatever their role; a store-scoped administrator cannot repoint the org's payout rail under every other store. (b) **A grant never exceeds its granter** — `403 BEYOND_YOUR_ACCESS`. This closed a role escalation older than store scoping: `developer` holds `tokens.manage`, and `POST /api/org/tokens` capped nothing, so a developer could mint an `administrator` token and reach billing, payouts and staff. Tokens, invitations and staff role/store edits are now capped at the caller's permissions and stores, and an omitted `storeIds` means the caller's own rather than `all`. (c) **You manage only those within your stores** — editing, disabling or removing a member and revoking a token are refused when the target reaches stores the caller does not, so a scoped administrator cannot lock out the all-stores one who could correct them. Readiness issue states stay org-keyed: they move a dashboard score, nothing a shopper or payment sees | `lib/store-scope.ts`, `lib/tenancy.ts`, `lib/auth/handler.ts`, `lib/actions/invoke.ts`, `lib/actions/authorization.ts`, `lib/actions/definitions/delivery.ts`, `lib/auth/reach.ts`, `app/api/org/`, `tests/integration/store-scope.test.ts`, `docs/API.md` §16 |
| D53 | 2026-11-19 | **Yes to code export (D15), yes to a theme marketplace and yes to theme export/import between stores (D19)** (owner, conditional on open-source platforms allowing code export — checked the same day). **What the check found:** the self-hosted platforms (Medusa, Saleor, Vendure, PrestaShop, WooCommerce) have no "export" feature because there is nothing to export *from* — the merchant already runs the code and owns the database. Hosted Shopify gives a theme download (zipped Liquid, or `shopify theme pull`/`push` between stores) plus CSV exports of products, customers, orders and discounts, never the platform; a purchased theme may be licensed to one store. PrestaShop exports a theme as a zip, the same package its Addons marketplace distributes. So the market norm is **the code is public and the data and design are portable**, which D26 already made true of Markii's code. **The decided shape, therefore:** (1) **Code export is two things.** (a) A **store export** — catalog, customers, orders, files and the design, in a format a self-hosted Markii (FSL, public) imports. (b) **The storefront as a Next.js app the merchant owns and deploys anywhere** (owner, same day: "code export as an app would be fine"). The condition on (b) is **one renderer, not two**: the block registry, `render.tsx`, the binding whitelist and the agent-document generators (`llms.txt`, `llms-full.txt`, JSON-LD) become a package that Markii's storefront and the exported app both import, so an export cannot drift from what Markii serves. The export is a Next.js project depending on that package, plus the theme package (2) and its assets. Its data source is **headless against the store's own storefront API** (catalog, search, cart, checkout on the merchant's own Stripe) — a fully standalone app with its own database is the self-hosted Markii that already exists, so it needs no second build. **Two prerequisites found on checking:** the storefront API has no product, collection, category or published-design reads yet (only cart, checkout, search, shopper auth and memberships), and shopper sessions are host-only cookies that the `proxy.ts` cross-origin guard refuses from another origin, correctly — so a headless app needs those reads and a non-cookie shopper credential, decided with D30's care; and `lib/builder/` imports `@/lib/db`, generators and storefront components today, so the renderer package is a refactor that puts data access behind an interface (`docs/BUILDER.md` §16). **The renderer package is licensed Apache 2.0 outright, and only it** (owner, same day — chosen over relying on FSL inside exports). It covers the code that turns a node tree into output: block definitions, `render.tsx`, bindings, styles, tokens, and the tree-to-Markdown/JSON-LD generators that keep an export's agent documents identical to the live store's. Everything else — data access, the action registry, checkout, billing, payments, agents, the editor, the dashboard — stays FSL-1.1-ALv2. That gives up protection for the drawing code alone, which is what an export must hand over anyway. **It takes effect when the package is split out, not before**: `lib/builder/` mixes database access into the renderer today, and licensing the folder as it stands would put that under Apache too. The package carries its own `LICENSE` and `NOTICE`; the Apache grant does not include the Markii name (TRADEMARK.md, D26). **An Apache release cannot be withdrawn** for the versions already published, so the package boundary must be right on first release. (2) **One portable unit, the theme package** — the node documents (pages, templates, regions), tokens, theme CSS and saved blocks as versioned JSON — serves store-to-store copy, the marketplace and the design half of a store export, so the three cannot diverge. **This is the constraint BUILDER.md §16 asked to settle before the theme system hardens:** a package must reference store data only through bindings or slugs/handles and never by row id, since ids do not survive a move. **Images travel inside the package** (owner asked to close the gap, same day): an image can be named in four places — the `image` block's `src`, a page's `seo.image`, `<img src>` in custom HTML and `url()` in theme CSS — and every one is an https URL, today usually the seller's `public-media`. On export each reference to the store's own media is **copied into the package and rewritten to a content-addressed `asset:{sha256}` token**; on import the assets are uploaded into the importing store's `public-media`, deduplicated by hash within that org, and the tokens rewritten to the new URLs in the same draft edit. ~~Storage quota is checked for the whole package~~ — **corrected on building it (same day): public images are not metered** (G5 counts the files merchants *sell*; `lib/commerce/media-usage.ts` leaves public images out by design), so a package is bounded by its own limits instead: 100 images, 5 MB each, 25 MB in all. **External URLs** (any host other than the store's own media) are kept with a warning in a store-to-store copy, and **refused in a marketplace submission** until bundled — a hotlink there would break, or track buyers, the day its host changes. **Product images are not theme assets**: they reach a theme through bindings to the importing store's own catalog, and travel only in a full store export. **Image rights rest with the image's original owner or creator** (owner, same day) — Markii does not clear, license or vouch for them, and whoever bundles an image into a theme is answerable to that owner for having the right to. Not a counsel item. What Markii still needs, as a host of content others upload, is a way for a rights holder to have an image taken down. (3) **An import is a draft edit by a person, never a publish** — it goes through the registry like any other write; custom HTML is rebuilt from the allowlist again on import; **head scripts never travel at all** — not in a marketplace theme, a file or a store-to-store copy (simplified from "arrive off" on building it: there is no off state to store). The importing store keeps its own; copying a script across is `builder.setHeadCode`, with `cms.scripts` and step-up, because a script is executable code from outside the store. (4) **The marketplace must not put Markii in the funds flow** — a paid theme is paid to its designer's own processor account, the way shoppers pay merchants (D4), or the marketplace launches free-only. Which one, theme licensing terms, and designer review are **open** and need counsel alongside the D26 licence review. **Built 2026-11-19 (owner asked, same day): the theme package, `builder.copyDesign` (same org), and file export/import with images inside** — `packages/renderer/src/theme-package.ts`, `lib/builder/theme-assets.ts`, `lib/actions/definitions/builder-package.ts`, `docs/API.md` §19. Both writes are `high` and replace the draft only; neither is undoable, so both refuse to overwrite unpublished work without `discardUnpublished`. A same-org copy keeps image URLs (the stores share the org's uploads); an export carries only the store's own uploads, by content hash; an import verifies hash, size and file signature and stores at a content-addressed path. **Found while building it:** a server read of a storage object URL returned the file after it had been deleted, with `no-store` and `no-cache` both set — so import uploads take a new path every time rather than one reused slot, which could have imported a file the person had just replaced. **Renderer split, stage 1 built 2026-11-20:** the drawing code imports nothing outside itself and three pure modules, held by `lib/builder/renderer-boundary.test.ts`; catalogue data, collection lookups (`membersOf` by handle) and the cart island now arrive through the render context. **The copyright holder is "Markii", a general partnership, with no individual named** (owner, 2026-11-20); the repo's `LICENSE` (FSL-1.1-ALv2, the official template), `TRADEMARK.md`, and `packages/renderer/LICENSE` + `NOTICE` (Apache 2.0, covering nothing until the code moves there) carry `Copyright 2026 Markii`. A notice may name an owner by a generally known designation, so that is valid as a notice; it does not by itself make the partnership the owner — each partner's contributions need a written assignment to it, and a CLA for anyone else. Counsel review (D26-licence) still stands. **Stage 2 built 2026-11-20:** the drawing code moved into `packages/renderer/src/` (`@markii/renderer/*`), imports rewritten rather than left behind as forwarding shims so each module has one home; `ThemeId` moved into the package's `themes.ts` and `lib/api/types.ts` re-exports it, so the frontend's type file stays FSL. The boundary test now walks every file in the package and refuses any import that leaves it. **Sign-in, database and hosting in an export are the owner's (owner, 2026-11-20):** "try to build as much as possible but implementation must be the owner's responsibility, same with db and their own hosting." So **Markii issues no cross-origin shopper credential** — the D30 question D53 left open is answered by not creating the thing it would have to protect. The exported app ships with a seam for shopper accounts that its owner fills with their own identity provider, on their own database, on their own host; Markii's shopper accounts stay host-only cookies on Markii's hosts, and the `proxy.ts` cross-origin guard stays as it is. What follows from it: **guest cart and checkout already work headless** (token-addressed, cookie-free). **Members-only products and memberships sell from an export too** (owner asked, same day): the export's *server* holds a per-store **storefront secret key** (`mksk_live_…`, migration 0050, its own table — never an API token) and names the shopper in `Markii-Shopper-Email`; Markii resolves that to the store's own `customers` row inside `currentCustomer()`, so every gate — cart, checkout, subscription checkout, the account routes — follows without a call site changing. The owner's sign-in is the trust root for which customer is asking, which is the merchant vouching for their own customers, not a new reach. A key from a browser (`Origin` present) is refused, a wrong or revoked key is a `401` rather than a quiet guest, minting is `high` with step-up, and the plaintext never reaches the audit log (`redactResult`, a new registry option). **Storefront read API built 2026-11-20** (`docs/API.md` §23): `GET /api/store` (published design as a theme package, no head code), `/api/products`, `/api/products/{slug}`, `/api/collections/{handle}` — public, credential-free CORS, nothing a shopper cannot already see. **The Next.js export is built (2026-11-20)** — `POST /api/builder/sites/:id/next-export`, a zip of `packages/renderer/src` plus the app scaffold `packages/renderer/next-app`, both Apache. It reads the store live (catalogue, published design, stock) and draws through the same renderer, so it cannot drift from Markii; whatever the merchant has not designed falls back to the renderer's own default layouts (`presets.ts` moved into the package for this, as did the theme shell and the product/collection JSON-LD — `structured-data.ts` — which Markii's routes now call too). **Checkout is the store's hosted cart**: the export's server builds the cart (as the named shopper, when there is one) and hands the shopper over with `?recover=`, so payment never touches the export and no second checkout exists. Adding a line now **claims the cart** for the shopper named, and checkout reads that claim when no session is present — what lets a member's cart clear the hosted checkout. The agent documents are proxied from the store with its pages pointed at the export and its APIs left on Markii. Verified by building and serving a real export against a live store: every route, Product and CollectionPage JSON-LD, a guest refused a members-only product, a member (stand-in sign-in plus a key) sold it with the cart claimed for them, and the key absent from every client bundle. **The full store export is built (2026-11-21)** — `store.export`, a registry action despite changing nothing, because it hands over every customer's personal data: a new `store.export` permission (owner and administrator), `high`, step-up, the download link redacted from the audit row. Every schema table is either exported or left out *with a reason* (`lib/store-export/spec.ts`), and a unit test fails on a new table that is neither. **The design travels as rows, not as a theme package** — draft, published and version history — which amends the line above that made the package "the design half of a store export": a package is a portable design and drops exactly what a store moving house needs (unpublished work, history). Custom scripts are scrubbed at export, past versions' snapshots included. Sold files travel as 24-hour signed links rather than bytes. **Import is an operator's shell command on the receiving deployment** (`pnpm store:import`), writing directly like `db:seed` because it restores history no action creates, all in one transaction, every foreign key remapped from Drizzle's metadata. Verified end to end by exporting a store through the action and importing it into a second org in the same database, where any id left unmapped would point at the source. **Not built yet:** the marketplace (paid versus free-only still open); the launch scope (G10) is unchanged | `docs/DECISIONS.md`, `docs/BUILDER.md` §16, `docs/PLAN.md` |
| D54 | 2026-11-30 | **The theme marketplace: any org may list a theme after a platform operator approves it, and a theme may be paid — straight to the designer's own Stripe account** (owner, answering D53's open questions; built the same day by Claude). **Money:** a paid theme is a Stripe Checkout Session created on the designer's connected account with no application fee — the D4 shape, so Markii never holds the money, never takes a cut, and refunds and receipts are the designer's. A licence is granted only when Stripe says the session is paid, checked server-side on the buyer's return (`marketplace.confirmPurchase`), never on the redirect. **Not metered** toward the designer's threshold fee — it is not a storefront sale; whether it should be is open for `docs/PRICING.md`. **Review:** a submission freezes the source store's *published* design as a theme package file (images inside, head code never); an operator approves a version, buyers get exactly that one, and a resubmission waits for review while the approved version keeps selling. Images must be the designer's own uploads. **Licence (owner, same day, after the first cut licensed every store of the buying org): the designer chooses** — up to four tiers, each a number of the buyer's stores or all of them, priced however they like; stores join a licence as the theme is installed on them, a deleted store frees its place, and an org may buy more licences. **Terms** follow other platforms' theme stores (licence by store count, customise freely, no resale or redistribution, sales final unless the designer refunds, the designer keeps ownership) plus two commitments of Markii's own: **Markii does not own marketplace themes and does not train AI models on them** (`lib/marketplace/terms.ts`, accepted by version and recorded in the audit row). A full refund on the designer's Stripe ends a licence (`charge.refunded`); `checkout.session.completed` grants one when the buyer never returns. A buyer keeps reinstalling what they paid for after the designer withdraws the listing; **an operator takedown stops every install, buyers' too**, because that is how an image's rights holder gets it removed (D53). Deleting the designer's account removes its listings and the licence records with them (what was installed stays in the buyer's draft); a purchase must not be able to block an account deletion. **Still for counsel** (with D26): a review of the terms text, which the team wrote in plain language. | `docs/API.md` §29, `lib/marketplace/`, `lib/actions/definitions/marketplace.ts` |
| D55 | 2026-12-03 | **Multi-language storefronts: content translations under `/{lang}/` paths** (owner chose this over labels-only and over per-language stores; built by Claude). A store has its own language — what its originals are written in, served unprefixed — and up to six more under `/{code}/`, from a starter set (en, es, fr, de, it, pt, ja) whose fixed storefront labels Markii translates. **One set of routes, not one per language:** `proxy.ts` strips the prefix and passes the language on a header it alone may set, and `loadSite` is the single place that reads it — an unoffered prefix, or the store's own language prefixed, is a 404, so each page has one address per language. **A translation is a separate row, never a column on the original** (`content_translations`: site, language, kind, entity id, `fields`) — products, collections, posts and builder documents (pages, templates, regions; node text keyed `node.{id}.{prop}`). **Text only:** price, images, options, links, slugs, layout and a members-only gate are the original's in every language, so a translation cannot add a page, move a link or ungate content. **Anything untranslated shows in the store's own language** — a half-translated store is complete, never broken. **Live when saved, not drafted with the design:** a translation can only replace text the original already shows, so there is nothing for a publish step to protect; documents are translated from their published copy. **Outdated is derived, not stored:** each field keeps a hash of the original it translated, and a changed original reads `outdated` per request. Slugs are not translated (`/fr/p/shirt`). hreflang alternates, a header switcher, a per-language sitemap and `llms.txt` per language follow from the same `SiteData`. **Stated gaps:** cart line titles, order email, option names, form labels, API error text and search stay in the store's own language; prices are formatted the same in every language; `<html lang>` stays the platform's until the storefront has its own root layout (it needs the dashboard's route-group layouts converted, and makes moving between storefront and dashboard a full page load). No agent may write a translation yet. **Amended 2026-12-05:** option names and values, forms, cart lines and search now follow the language — option and choice translations are display labels over the original values (matched by position, so shown only while current), keyed by option name or field name because neither has a stable id; cart lines are renamed in the response, never in pricing or the order snapshot. **Order mail follows too (same day, migration 0058):** the language a cart was last written or checked out in is copied to `orders.language`, and every order email and the cart reminder go out in it — or else in the store's own language, no longer English regardless. Stored order lines keep the original names (the merchant's record); only the mail is named in translation. Built with it: **completion sends the receipt itself** — once, from `completeCheckout`, whichever caller won — because a card order had been sending no mail at all. **Amended 2026-12-07:** prices are formatted for the page's language (`Intl`, never converted) on every shopper surface, which also made the product page and the cart agree; agent documents keep one language-free format. Shopper account mail follows the sign-up language (`user_metadata.lang`, trusted for wording only and only among the store's languages). **Same day, later:** shopper-facing refusals on the storefront's routes carry a message id and are worded in the request's language — the prefix when offered, else the store's own language — with code, status and details unchanged; the English is exactly what those routes always said, and the same refusal raised anywhere else stays English. The cart island stopped matching the word "sign in" in a message and reads `details.reason`. **Later still:**

- **What else follows the language.** The cart's tax and shipping notes, discount-code rejections, cart line issues (an `unavailable` issue gained a machine `cause`), downloads (falling back to the order's language, since the link comes from the receipt), form field errors (by translated label), zod's and the generic 500's sentence on storefront routes, Supabase sign-up refusals (mapped by code, never passed through), the renewal notice's date, the throttle's 429 sentence, and the subscription route's card refusal.
- **`<html lang>`.** Storefronts got their own root layout to carry it. The trade-off named above was avoided: Markii's four route groups moved under one `(platform)` group sharing one root layout, so the only full page load is between a storefront and the platform, which are different hosts anyway. `experimental.globalNotFound` serves URLs no route matches.
- **Still English.** Stripe's own reasons and routes outside the storefront tree.
- **The read API follows (2026-12-08).** It had been translating by accident — products, collections and posts already came through `loadSite` and `storefrontPosts` in the prefix's language — while option labels, pages, the design and forms did not, so a `/fr/` answer was half French with no way to tell. Now every route applies the same translations as its page, `GET /api/store` says which language it answered in and which exist, and translations stay labels beside the original values a client posts back.
- **The Next.js export follows (same day).** Its pages moved under `app/[lang]/`, the Next-documented shape, rather than reading a request header: a header would make the language invisible to the route and every page dynamic for a reason the merchant cannot see. The store's own language stays unprefixed through a rewrite to a sentinel `lang` (`_`, never a language code) in the export's own `proxy.ts`, so an export answers at exactly Markii's addresses. The one exception is the 404 page, which has no route parameter: the proxy passes the language on a header it alone sets. `next/root-params` would avoid that, but its types are generated per app and would not type-check in this repository, where the scaffold is compiled too. An empty `generateStaticParams` was tried to cache pages after first render and dropped: a statically rendered page that 404s cannot read that header. Verified by building the scaffold with `next build` and running it against a throwaway French store.
| `docs/API.md` §30, `lib/i18n/`, `lib/actions/definitions/translations.ts`, `packages/renderer/src/i18n.tsx` |
| D56 | 2026-12-18 | **Markii Payments: Markii opens a Stripe account for merchants who do not want to bring one** (owner asked for it; the terms were chosen by Claude to fit D4, open to owner review). D4 left this open as "Express, optional later, never penalized", and its conditions hold: same price, no platform fee, Stripe's fee passed through, not the default. **D4's objection was liability, and current Stripe settings remove it**: accounts are created with `losses.payments = stripe` and `fees.payer = account`, so Stripe, not Markii, carries unpaid chargebacks, and Stripe bills the merchant its own fee with no per-account Connect charge to Markii. Payments stay direct charges on the merchant's account with no `application_fee_amount`. **Markii's own fee is the threshold fee and nothing else** (owner, 2026-12-18): these sales meter like any other rail's, nothing is charged below the threshold, and the fee goes on the Markii invoice rather than being taken from a payment. **Rejected: charging on Markii's own account and paying merchants out** — that holds merchant funds, makes Markii the seller of record and the one liable for disputes. The price of Stripe carrying losses is that its embedded screens must be used for onboarding, account management and notices. **An org can now change accounts, so each payment records its own** (migration 0060): before this, refunds and renewals used whichever account was connected at the time, which would have failed after any move. **The claim to watch:** "your own rates, negotiable" is true only of a merchant's own account; under Markii Payments the rate is Stripe's standard one. Found on the way: `payments.connectRail`, `disconnectRail` and the feed actions wrote outside their transaction, so a **dry run** changed the payout wallet for real; fixed. | `docs/API.md` §8, `lib/payments/managed.ts`, `lib/payments/accounts.ts` |
| D57 | 2026-12-21 | **AI agents may buy by card for their customers, unless the merchant says no** (owner: agents should be able to pay in fiat, and automated checkout on a customer's behalf is acceptable unless the merchant objects). **It reuses the shopper's cart**: `agent.md` and `llms.txt` tell an agent to fill a cart through `/api/cart` and open `/cart?recover={token}`, where the customer pays or an authorised agent completes the page. So price, tax, shipping, stock and currency are decided in the one place they already were, and card details only ever enter Stripe's form. **The merchant's refusal is `paymentProviders.agentCheckout: false`, and it is a published request, not a block** — an agent in a browser cannot be reliably told from a person, and the setting's copy says so. **Not built: agents paying by card with no checkout page.** Stripe's shared payment tokens do this; for platforms its programme was US-only and behind a waitlist when checked on this date, so it starts with an application rather than code. x402 remains on Base Sepolia, a test network | `lib/generators.ts`, `docs/API.md` §2, §23 |
| D58 | 2026-12-21 | **Card is the default payment method for a new store; x402 is off until the merchant switches it on** (owner). x402 settles on Base Sepolia, a test network, so as the default it marked orders paid that nobody had paid for. **What follows from card being on before a Stripe account exists:** the cart, `agent.md` and `llms.txt` offer only rails that can take a payment now (`usableRails`), the setup checklist counts payments as done by card alone, and readiness raises `CARD_NOT_READY` or `ONLY_TEST_PAYMENTS`, both critical. `POST /api/checkout/session` with no `rail` opens card, unless the store takes only x402. **The four stores that already existed (three demo, one test) were switched too**, the same day at the owner's request; migration 0061 is applied. Revisit the x402 half when it moves to a real network | `lib/db/schema.ts`, `lib/payments/index.ts`, `lib/setup/checklist.ts`, `lib/readiness/rules.ts`, migration 0061 |
| D59 | 2026-12-21 | **The sales fee comes out of each card sale above the threshold, and an Enterprise plan may pay it monthly instead** (owner). It had been a line on the monthly Markii invoice, and D4 said Markii takes nothing from a payment; that half of D4 is reversed. **The merchant pays, not the shopper** (owner): the checkout price is unchanged, and Stripe sends Markii its share of the charge. **Still true from D4 and D56:** direct charges on the merchant's own account, no funds held, Stripe carrying losses, and the same fee whichever Stripe account they use. **How (Claude, open to review):** the marginal formula of `docs/PRICING.md` §4.3 run on one sale, so the sale that crosses the line pays only on the part above it; frozen at checkout; returned in proportion on refunds, including ones made in Stripe's dashboard; and dropped rather than losing the sale if Stripe refuses it. The ledger records what each sale settled, so the month never bills it again. It applies during the free month, as the published example already said. **Enterprise** (owner): by agreement, no published price, switched on by a Markii operator. The operator's terms are an offer; the merchant confirms and pays, so nobody at Markii can charge a card by typing a number. Billed monthly only | `lib/billing/sale-fee.ts`, `lib/billing/close.ts`, `docs/PRICING.md` §4.6, `docs/API.md` §17, §26, migration 0062 |
| D60 | 2026-12-23 | **Something marked not taxable is never taxed, with manual rates as with Stripe Tax** (owner: tax should not apply to what a merchant set as not taxable, if they can choose that). Reverses D46, which kept the manual path ignoring the flag and told merchants so. A manual rate is still one rate; it now applies only to the goods that are taxed. **Two consequences chosen by Claude, open to owner review**: delivery is taxed in the proportion the taxed goods make up of the basket, so an untaxed order has no tax on delivery either; and a cart with nothing taxable no longer needs a rate for its destination. When it changed, no variant in the database was marked untaxed and no store had tax settings, so no merchant's collected tax moved. **Extended the same day (owner): a product without options can be marked too** (`products.taxable`, migration 0063); one with options is marked per variant, and new variants start from the product's setting. **Also chosen by Claude**: a renewing membership marked not taxable sells on a manual-rate store and its renewals carry no Stripe Tax, because the refusal exists only to stop renewals silently losing tax they owe | `docs/API.md` §18.6, `lib/commerce/tax-lines.ts`, `lib/commerce/tax.ts`, `components/dashboard/variant-editor.tsx` |
| D61 | 2026-12-24 | **Counting stock is the merchant's choice, and so is showing the count** (owner: make it available if the merchant chooses for downloads and memberships, or optional to display). Every product had to have a number, so a download or a membership was sold out until someone typed one. Two product settings, `trackStock` and `showStock` (migration 0064). **Chosen by Claude, open to owner review**: both are offered on every product, not only digital ones, because a product is created before its file is attached and a made-to-order item has the same need; a download or membership starts uncounted only when nobody ever gave it a number, so a record that ships with a download, or an ebook that sold out its hundred copies, does not go back on sale by itself; products with licence keys keep counting, because keys run out; a private count is private on every public surface (`stock: null`), not only on the page; and no existing product was changed, so a merchant with a download at zero unticks the box | `docs/API.md` §4, §23, `packages/renderer/src/stock.ts`, `lib/commerce/live-stock.ts`, `components/dashboard/product-form.tsx` |
| D62 | 2026-12-24 | **All files are on Vercel Blob, not Supabase Storage** (owner: move all file storage, large uploads from the browser included, since Markii already pays for Vercel Pro; and state the upload limits wherever they matter). Amends D6, which put files on Supabase; the database and sign-ins stay there. **Two stores**, because a Blob store is public or private for good: photos and theme images in one, sold files, exports and theme files in the other. Files to sell go from the browser straight to storage, which also fixes uploads over 4.5 MB: Vercel had been refusing them in production whatever the screen said. **Chosen by Claude, open to owner review**: a sold file can be up to 5 GB (it was 2 GB on paper), a CSV is 4 MB (the 10 MB it claimed never worked), and an upload in progress counts against the plan's storage. **Cost**, Vercel's published US example rates, 2026-12-24: storage $0.023 per GB a month against Supabase's $0.125; delivery $0.05 per GB, plus $0.06 when the file is not in Vercel's cache, against $0.09. So a 5 GB file costs up to about $0.55 each time it is downloaded, and the 10-a-day limit on each link (G12) is what bounds it. **Accepted**: a download is saved under a plain-letters version of its name, because Vercel takes the name from the stored path. Nothing was moved: no merchant had a file for sale | `lib/storage/`, `lib/commerce/file-uploads.ts`, `lib/upload-limits.ts`, `docs/API.md` §4, §18.8 |
| D63 | 2026-12-24 | **Markii's own pages come in light, dark and auto** (owner), replacing the light-only rule in `DESIGN.md`. Every switch shows all three options (owner). **Chosen by Claude, open to owner review**: auto means the device's own setting and is the default, so a visitor whose device is dark now sees Markii dark without choosing it; the choice is kept in the browser (`localStorage`), not on the account, because a cookie read on the server would make every marketing page dynamic; and storefronts are left out, because a store's look is its merchant's design | `lib/theme.ts`, `components/theme-switch.tsx`, `app/globals.css`, `DESIGN.md` |
| D64 | 2026-12-25 | **Invitations are accepted by the invited address, and granting access needs a person** (owner asked for working invitations and protected team changes). Inviting someone had sent nothing and could never be accepted. **Chosen by Claude, open to owner review**: the confirmed email address is what admits someone, not the link, so a forwarded link is harmless and the inviter can be shown it when mail fails; an invitation does not expire, since it can be cancelled; someone who signs up while invited gets no organization of their own, because it would start a free month they did not ask for; inviting, changing a role and creating a token are `high` with step-up, so **an API token can no longer mint tokens, invite or change roles**, only propose it; and removing a person or a token waits for neither a second factor nor a bill nor a suspension | `lib/auth/invitations.ts`, `lib/actions/definitions/team.ts`, `docs/API.md` §16 |
| D65 | 2026-12-25 | **Deleting a store needs a person with a fresh second factor, and every store, catalogue and organization change is audited** (owner approved the plan). One request from any developer or API token could delete a store with its customers, posts and sold licence keys, leaving no record. **Chosen by Claude, open to owner review**: `sites.delete` is `high` with step-up, so **an API token can no longer delete a store**, only count what would go; everything else stays `low` or `medium`, so integrations that manage stores and products keep working; **a product that has sold a licence key cannot be deleted**, because the buyer's key would go with it, and is turned off instead; the organization's details stay editable while a bill is unpaid but no longer during a suspension. An import still writes one audit row per variant set rather than one per product | `lib/actions/definitions/sites.ts`, `org.ts`, `catalog.ts`, `docs/API.md` §2–4, §16 |
| D66 | 2026-12-25 | **Markii emails the merchant about each new order, and each store can switch it off** (owner approved the plan). Nothing had told a merchant about a sale. **Chosen by Claude, open to owner review**: on by default, existing stores included; sent to the organization's billing email, the one address every organization has (changed on the Billing page), with the customer as Reply-To; Markii's own mail (Resend), never the store's sending domain; at most 200 a day per store, because the same stream carries sign-in codes and invoices for everyone. A subscription's first payment and its renewals create no order, so they send nothing | `lib/email/new-order.ts`, migration 0066, `docs/API.md` §24 |
| D67 | 2026-12-25 | **Google Merchant sync moved to Google's Merchant API, sends every product, and uses each store's own language and a country the merchant chooses** (owner asked for the limits to go). It had sent the first 50 products of all stores together, always as English for the US, through the Content API, which Google retired on 2026-08-18. **Found while doing it**: the pasted key was handed whole to Google's auth library, which for an `external_account` credential reads a named server file and posts it to a named address; now only a service account's email and private key are used. Nobody had connected Google. **Chosen by Claude, open to owner review**: one country per organization; a page of 200 per request rather than a background job; products with no photo or price, members-only products and renewing memberships are left out and counted; one offer per product at its lowest price, not one per variant; no schedule, so the merchant syncs again within Google's 30 days | `lib/google-merchant/`, `docs/API.md` §8 |
| D68 | 2026-12-25 | **Every call to an outside service has a time limit, and no answer is never reported as a refusal** (owner approved the plan). Calls to Stripe and the email services had none, many run inside a database transaction, and the pool is five connections, so a few stuck calls could stop checkout for every store. **Chosen by Claude, open to owner review**: 10 seconds to read, 30 to write, in one place (`lib/http/outbound.ts`), with a unit test that fails on a server `fetch` without a limit; the limit covers the whole reply, because callers read a body that was cut off as an empty success. A refund Stripe did not confirm is `502` and says the money may have gone back, where it used to say Stripe had refused. **Found while doing it**: the monthly fee line relied on an idempotency key Stripe forgets after a day, so a line whose answer was lost would have been billed again a month later; an earlier line is now looked for first. The store transactions export also stops cutting off at 1,000 rows: over 10,000 it refuses, like the orders export. |
| D69 | 2026-12-25 | **Google products are sent again every day** (owner asked for the sync to run by itself). **Chosen by Claude, open to owner review**: only after a merchant has synced once themselves, because connecting an account is not yet asking to publish the catalogue; once a day each, on an hourly job that carries on where it ran out of time; no audit rows, since it repeats a choice a person made; nothing is sent while the account's stores are offline; each product now expires 14 days after it was last sent (Google's default is 30), so a deleted one leaves by itself and two weeks of failures do not empty a merchant's listings | `lib/google-merchant/run.ts`, `docs/API.md` §8, §25 |
| D70 | 2026-12-25 | **An owner can close their account: offline at once, deleted after 30 days, reopenable until then** (owner asked for account closing). **Chosen by Claude, open to owner review**: the owner only, with a fresh second factor, never a role or token; the plan runs to the end of its period and is not refunded; shoppers' memberships pause on closing and are cancelled at deletion; 30 days to change their mind; kept afterwards are Markii's own amounts of sales and fees, an emptied organization row, and themes other merchants paid for, which leave the marketplace but still install for them; a suspended account cannot be closed or erased, so closing is no way out of a review; if Stripe or another service will not confirm its part, deletion waits, but no longer than 60 days, because a disconnected Stripe account must not keep shoppers' data here for good. **Exporting a store is now allowed while a bill is unpaid**, not only while closed: an unpaid account holds the store, never the data | `lib/account/`, `lib/actions/definitions/org.ts`, migration 0067, `docs/API.md` §16, §25 |
| D71 | 2026-12-25 | **Stored files nothing uses are deleted every night** (owner asked for unused photos, then any unused storage, to be cleaned up). Nothing had removed a photo taken off a product, an export after its link died, or a theme file never imported. **Chosen by Claude, open to owner review**: a photo goes 30 days after it was stored, and not while a change from the last 30 days names it, so an undo still finds it; exports and unfinished theme uploads go after 2 days. **A photo is in use if its id appears anywhere in the database**, not in a list of places photos can be, because the place such a list forgets would lose merchants' photos for good. Paths and organizations it does not know are kept and counted | `lib/storage/cleanup.ts`, `docs/API.md` §25 |
| D72 | 2026-12-25 | **Shoppers can reset and change their password, and see their orders, tracking, downloads and licence keys** (owner asked for both). **Chosen by Claude, open to owner review**: the reset link goes to the store's own `/account/reset` rather than through Supabase's verify address, because that only sends people on to hosts on an allowlist and merchants' own domains are not on it; opening the link never spends it, since mail scanners open links; a new password signs out every other device; a guest order shows once its address is confirmed by its owner; downloads and licence keys ask for the password again after 15 minutes (D40), and nothing else on the page does | `lib/auth/shopper-password.ts`, `lib/storefront/shopper-orders.ts`, `docs/API.md` §18.9 |
| D73 | 2026-12-25 | **A failed membership renewal is told to the member and the merchant** (owner asked for it). Before, access stopped and nobody knew why. **Chosen by Claude, open to owner review**: one email each per unpaid invoice, not per attempt; the member's comes from the store and links to Stripe's page for that invoice; the merchant's goes to the billing email, capped at 50 a day per store, with no off switch; access is not extended while a payment is owed; a subscription ended in Stripe is recorded as no longer renewing | `lib/commerce/membership-failures.ts`, `docs/API.md` §18.9 |
| D74 | 2026-12-25 | **Merchants decide how long a member keeps access while a renewal payment is owed** (owner). **Chosen by Claude, open to owner review**: it is set per tier rather than per store, since a yearly tier may deserve longer than a monthly one; 0 to 30 days, starting at 3, for existing tiers too; a renewal Stripe has not charged yet is always covered for a day, even at 0; paying late does not add free days; cancelling while a payment is owed ends the subscription at once, so the card is not tried again. Amends D73, which extended nothing | `lib/commerce/memberships.ts` (`accessEndsAt`), `docs/API.md` §18.9 |
| D75 | 2026-12-25 | **A paid checkout always ends in an order or an email, and Markii is told daily what failed** (owner approved the plan). A Stripe event cut off part-way was answered as a duplicate when Stripe sent it again, so its order was never made, and a payment for the wrong amount told nobody. **Chosen by Claude, open to owner review**: an event left unfinished for 10 minutes may be taken over; Stripe is also asked about unfinished checkouts at about 1, 4, 16 and 64 hours, for 7 days, not every hour, because most are only abandoned; a payment for a different amount never makes an order, since only the merchant can say what it was for; the report goes out at 11:00 UTC and only when there is something in it, which means it cannot report its own absence; the record of each job is kept 90 days | `lib/commerce/lost-payments.ts`, `lib/cron/`, migration 0070, `docs/API.md` §17, §25 |
| D76 | 2026-12-25 | **A customer's dispute is shown on its order with the deadline, and emailed to the merchant** (owner approved the plan). Nothing had said there was one, and not replying in time loses the money. It is the free half of D20. **Chosen by Claude, open to owner review**: the merchant replies in Stripe, not in Markii; the email goes to the billing email, once per stage, with no off switch; a failed email is retried through Stripe's own redelivery, unlike every other notice, because this one costs money when lost; no reminder before the deadline, which D20 puts in the paid add-on; disputed membership payments are emailed only, having no order | `lib/payments/disputes.ts`, migration 0071, `docs/API.md` §20 |
| D77 | 2026-12-25 | **Page views are kept for 13 months, and what Stripe sent with an event for 90 days** (owner). Both were kept for good. Thirteen months lets a merchant compare a month with the same one last year. The Stripe event itself stays, because its id is what stops it being acted on twice. **Chosen by Claude, open to owner review**: the two dashboard totals that counted all time now say "last 13 months"; a count never reaches past the limit, even before the nightly job has run; the job works in batches for at most a minute a night | `lib/retention.ts`, `lib/cron/old-records.ts`, `docs/API.md` §6, §25 |
| D78 | 2026-12-25 | **Stock held by a checkout is free the moment the hold expires, and products with no variants are held like any other** (owner asked for both fixes). An abandoned checkout could keep the last unit sold out until somebody else checked out, and two shoppers could both pay for the last unit of a simple product. **Chosen by Claude, open to owner review**: no new table, because an open checkout already records what it is buying; a simple product's stock number is unchanged while held, since it is the one the merchant typed; the Google sync ignores holds, or an item would be listed as sold out for a day because someone was paying for it; a payment that arrives after its hold expired still becomes an order, as before, so that one case can still oversell | `lib/commerce/held-stock.ts`, `lib/commerce/reservations.ts`, `docs/API.md` §18.4, §25 |
| D79 | 2026-12-25 | **Markii's own contact form is limited, and a customer's orders are found by index** (owner asked for both). Anyone could post to the form without limit, and each message is an email from the account that also carries sign-in codes and invoices. **Chosen by Claude, open to owner review**: 5 an hour per address, 3 an hour per sender email, 100 a day in total; every refusal names the support address, because someone may need help; the daily total means a determined flood can close the form until midnight UTC, which costs less than the platform's email. The shopper's order list looks up signed-in and guest orders separately, because Postgres ignored both indexes when they were one condition with a page limit | `lib/contact-limits.ts`, `lib/storefront/shopper-orders.ts`, migration 0072, `docs/API.md` §16, §18.3 |
| D80 | 2026-12-25 | **Merchants decide how long abandoned carts are kept, up to a limit that rises with the plan and is agreed per merchant on Enterprise** (owner). They were kept for good, with shoppers' emails and addresses. **Chosen by Claude, open to owner review**: 30 days unless changed, 7 at the least, at most 90 on Starter, 180 on Growth, 365 on Scale and three years on Enterprise (Scale's limit for terms recorded before this); the days count from when a cart stops working, so one a shopper can still open is never deleted; the choice is per store; a move to a smaller plan applies its limit that night but keeps the choice; carts that became orders are not touched, nor is one whose payment is unsettled or that still holds stock | `lib/retention.ts`, `lib/plans.ts`, `lib/cron/old-carts.ts`, migration 0073, `docs/API.md` §24, §25 |
| D81 | 2026-12-25 | **Markii emails the merchant when something runs low or sells out** (owner asked). **Chosen by Claude, open to owner review**: on by default at 5 or fewer, set per store from 0 to 10,000 or off; one email per store per hour at most, naming everything that fell, to the billing email like new orders; each drop is told once and again only after restocking; an item is only recorded the first time it is seen, so nobody is sent their whole catalogue; stock in a checkout that has not been paid still counts as on hand; one threshold per store, not per product | `lib/email/low-stock.ts`, migration 0074, `docs/API.md` §24, §25 |
| D82 | 2026-12-25 | **The customer list can be exported as a CSV** (owner asked). **Chosen by Claude, open to owner review**: owners and administrators only, with a second factor and an audit row, unlike the orders export, because it is every customer's personal data at once; tokens and agents get a count and no file; spend is per currency; private notes and addresses are left out; still open when a bill is unpaid. The customer screens now show spend per currency too: they had added currencies together. Text that a spreadsheet would run as a formula is made plain in every CSV | `lib/actions/definitions/customer-export.ts`, `lib/csv.ts`, `docs/API.md` §18.3 |
| D83 | 2026-12-25 | **Sales totals are per currency, after refunds, and leave out x402** (owner asked for them to be fixed). Overview, Settlements and each store's page had added every currency together under a dollar sign, counted refunded money as earned, and counted x402, which settles on a test network. **Chosen by Claude, open to owner review**: the figure shown is after refunds, with the number of test orders left out said beside it; a customer's spend follows the same rule; stores are ranked by number of orders, since amounts in two currencies cannot be compared. Not included: membership renewals, which make no order, and lost disputes, which are not taken off. x402 sales counted toward Markii's fee threshold until D86. |
| D84 | 2026-12-25 | **The merchant is emailed about a refund made in Stripe, and about one that did not reach the customer** (owner asked). Both had only been noted on the order, with the amount in raw minor units. **Chosen by Claude, open to owner review**: to the billing email, once per refund, at most 50 a day; Markii still records nothing by itself, because Stripe does not say which items came back (D36). |
| D85 | 2026-12-25 | **Receipts and download links that did not go out are sent again** (owner asked). Nothing had retried them. **Chosen by Claude, open to owner review**: hourly, waiting twice as long each time, for three days; the merchant is told once per order after four hours; an address that bounced or is suppressed is never tried again. Other order emails (shipping, refund and cancellation notices) are not retried. |
| D86 | 2026-12-25 | **x402 sales do not count toward Markii's sales threshold** (owner). It settles on a test network, so counting them could start a merchant's fee on money nobody received. They are recorded as `test`, which every fee calculation leaves out, and a refund copies the label. The connected database held no recorded sales and no closed periods, so there was nothing to correct. |
| D87 | 2026-12-25 | **x402 is on hold until the owner makes it live** (owner). No store offers it, no checkout accepts it, and neither the switch nor a wallet can be set; no store had it on. `lib/x402-hold.ts` is the one switch, and lists what must be done first. **Chosen by Claude, open to owner review**: the code stays, and still runs where `DEMO_SKIP_PAYMENT_VERIFICATION=1` outside production, because the integration tests buy with it; a store's earlier choice and wallet are kept; past x402 orders still show, labelled as tests; marketing no longer mentions it. This suspends the x402 parts of D5 and D58. |
| D88 | 2026-12-25 | **Orders carry the delivery address and option, and a product without options can be shipped** (owner asked). The address a shopper typed stayed on the checkout and no merchant ever saw it; the option they paid for was not kept at all; changing the option failed; and a product without options always sold with no delivery charge and no address. **Chosen by Claude, open to owner review**: `products.requires_shipping` is null until the merchant answers, and null sells exactly as before, so no live store's checkout changed; the Health page lists those products, and a new product made on the form must answer. Something delivered cannot be paid for without a name, street, city and country. States match by code or by name, for zones and manual tax rates alike. Past orders get their address back from their checkout; the option they chose was never stored, so it stays unknown. |
| D89 | 2026-12-25 | **A membership bought without signing in waits for the buyer's email address** (owner asked). Guests paid for a one-time membership and got nothing but a note asking the merchant to grant it by hand. It now goes to the store's customer record for the address they gave, and works once someone signs in having confirmed that address. The receipt, the cart and the thank-you page say so. **Chosen by Claude, open to owner review**: the time runs from the purchase, not from the first sign-in; the order still counts as a guest's; a cart with a membership and no address is refused before payment; the one-request agent checkout refuses memberships. Orders from before this are not changed: their note still asks for a manual grant. |
| D90 | 2026-12-25 | **A product that comes in options cannot be bought without choosing one** (owner asked). The cart API accepted it, charged the product's own price and took no option's stock. The only option is chosen for the buyer; between several it is refused, and a cart whose product gained options since must be changed before paying. |
| D91 | 2026-12-25 | **The refund email says how the money came back** (owner asked). Every one said the store had sent it directly, card refunds made by Stripe included. |
| D92 | 2026-12-25 | **An order asks for shipping only when something on it ships** (owner asked). Downloads and memberships read "unfulfilled" for good, and so did orders refunded before they went out. **Chosen by Claude, open to owner review**: whether a line ships is stored when it is sold and never changes with the catalogue; a product nobody was asked about ships unless it is a download, a licence key or a membership; an order refunded before anything was sent reads "No shipping". Past orders are worked out from the catalogue as it is now. |
| D93 | 2026-12-25 | **A new member of a renewing membership pays the price the store shows** (owner asked). The first Stripe price made for a product was reused for good, so a changed price, currency or interval, or a second option, still charged the old terms. The price is now found on Stripe by what it charges. **Chosen by Claude, open to owner review**: members who already renew keep the price they joined at; no discount applied to a renewing membership, because Stripe never charged the discounted amount the cart showed (**now D94**). |
| D94 | 2026-12-25 | **The merchant decides what a discount does to a membership that renews** (owner asked), on each discount: nothing, the first payment only, or every payment. **Chosen by Claude, open to owner review**: nothing until they choose, so no existing discount starts giving money away on every renewal; members keep what they joined with; it counts as one use, not one per renewal; it cannot cover the whole price, so a free first month is not possible yet, because Stripe would start it with no card and nobody confirming. The cart now says what each later payment is. |
| D95 | 2026-12-25 | **A discount on a rule-based collection applies to what matches the rules when the cart is priced** (owner asked). It only ever looked at hand-picked lists, so it never applied. **Chosen by Claude, open to owner review**: a product that stops matching loses the discount, in carts already filled as well; the shopper's own open checkout does not count as the item going out of stock. |
| D96 | 2026-12-26 | **A shopper who has been charged always gets their order, and an order can cost nothing** (owner asked). One declined card ended the checkout, so a second card was charged and the page said "already failed"; taking over 15 minutes did the same. Stripe is now asked before a closed checkout is refused, and a decline leaves it open with its stock held. A code for the whole price, or an item priced at zero, was sent to Stripe, which refuses zero; it is now an order at once. **Chosen by Claude, open to owner review**: a free order needs an email address; it works on a store with no payments set up; a "once per customer" code holds a guest to one free order per address (paid orders still do not check guests); a free order is undone by cancelling it. Totals above zero but below Stripe's minimum are still refused. |
| D97 | 2026-12-26 | **A refund takes back one licence key per unit, a key taken back is not sold again, and owed keys are sent once there are some** (owner asked). Refunding one of three keys took all three; they went back on sale, so a stranger got a key the first customer still had; and an order placed when the keys had run out never got any, though its timeline said to re-issue them. **Chosen by Claude, open to owner review**: the merchant may choose which keys to take back, else units still owed go first, then the last keys given out; only the merchant puts a key back on sale; new keys go to waiting orders before anyone else, oldest first, and those customers are emailed; a merchant who sent one by hand marks it as sent; a download is withdrawn only once every copy is refunded. Migration 0078. |
| D98 | 2026-12-26 | **Only what was sent counts as shipped, and a shipment can be corrected or cancelled** (owner asked). `orders.fulfill` took the statuses `pending` and `cancelled` and counted those units as shipped all the same, and nothing entered could be changed afterwards, a wrong tracking number included. **Chosen by Claude, open to owner review**: those two statuses are refused when recording a shipment; details are edited in place, and undoable; the customer is emailed only if the merchant asks, in words that do not announce a second parcel; which units went out changes only by cancelling and recording again; cancelling keeps the shipment on the order, moves no stock or money, tells nobody, and is refused once the order itself is cancelled, because that already decided what went back to stock. No migration. |
| D99 | 2026-12-26 | **"Once per customer" on a discount covers guests** (owner asked). It was checked only for a signed-in shopper, so a guest could use such a code on every paid order; and the dashboard had no field for it. **Chosen by Claude, open to owner review**: a customer is their account or their email address, either one; if giving the address takes the discount off, checkout stops and shows the new total once, rather than charging it unasked; a discount limited this way needs an address before checkout opens; and when one person has several checkouts open on it, only the newest can be paid, the older payments being cancelled at Stripe, unpaid memberships included. **Accepted limits**: a different address is a different customer; typing someone else's address shows whether they used that code, and paying with it can call off a checkout they have open; two memberships started at the same instant can both be paid; and the discount's *total* limit could still be passed by checkouts already open when it ran out (closed by D109). No migration. |
| D100 | 2026-12-26 | **Erasing a customer removes their details everywhere at that store, guests included** (owner approved these three). Deleting a customer removed only the record, so their email, name, phone and address stayed on past orders, timelines, the email log, carts, checkouts and downloads; and a guest could not be erased at all. (1) Past orders lose the details unless the merchant ticks a box to keep them, because some countries require them on sales records for years; (2) a guest is erased from any of their orders, which covers every order under that email address; (3) it is refused while an order has items to send, is owed licence keys or has an open dispute, though the rest can go if the orders keep theirs. **Chosen by Claude, open to owner review**: country and state stay, because tax was worked out from them; the "never email" and blocked-sender lists stay; it is also refused for the few minutes a checkout of theirs is open; an order another account placed with their email address counts as theirs; and `orders.resendConfirmation` no longer stores the address in the audit log. **Accepted limits**: names typed into the merchant's own notes, the shopper's sign-in (other stores may use it), Stripe's own records, and Markii's copies of Stripe events, which go after 90 days. No migration. |
| D101 | 2026-12-26 | **Shoppers can pay with methods that finish on another page** (owner asked). Klarna, Affirm, Cash App, Amazon Pay, Bancontact and other bank payments were offered by the card form and then refused by Stripe, because it was given no page to send the shopper back to. They now come back to the store's own cart page, in their language, and see their order; one who did not pay gets their cart back and is told nothing was charged; one whose payment is still on its way is told to wait, never to pay again. **Chosen by Claude, open to owner review**: the checkout's id travels in the address rather than in the browser, because a phone's payment app can return to a different one; a merchant's own Markii plan is paid by card only, because the Billing page says card throughout and can show no other kind. **Accepted limit**: which methods a store offers is set in its own Stripe account, not in Markii. No migration. |
| D102 | 2026-12-26 | **One store can no longer hold up another's abandoned cart emails, and they do not go to someone who has bought** (owner asked). The hourly job took the 200 oldest carts of every store together. Carts of a store that was offline, and empty ones, were passed over but stayed among the 200, so enough of them stopped every other store's reminders for up to a day. And someone who bought from a different cart, or joined by a renewing membership, was still told they had left something behind. The job now goes store by store, 25 carts at a time, in a different order each run, and says when it ran out of time. **Chosen by Claude, open to owner review**: no reminder to a person, by account or email address, who bought from that store in the last day, became a member of what is in the cart, is using another cart, or was reminded in the last day; of several carts the newest one is used; a cart with a card payment that may still go through waits, and so does one Stripe could not answer about. |
| D103 | 2026-12-26 | **A wrong email or delivery address on an order can be corrected** (owner asked). Nothing could change either: a receipt could be sent to another address, but the order, its downloads and a guest's membership stayed with the wrong one. **Chosen by Claude, open to owner review**: the address can change only while something is still to be sent; what was charged for tax and delivery is not worked out again, and the order says so when the country, state or postal code changed; the customer is not emailed about an address; for an email the merchant is offered to send the receipt, download links and licence keys again, ticked by default; a guest's membership goes to the new address, unless someone has signed in with the old one, it holds time from another purchase, or the new address already has it, which the timeline then says; the timeline keeps both email addresses but never the delivery address, the audit log keeps neither, and erasing the customer removes them. **Accepted limits**: not undoable; links already emailed to the old address keep working until they are revoked or run out. |
| D104 | 2026-12-26 | **Every store has a stock location, and imports bring each variant's stock** (owner asked). Stock for a product with options is kept at a location, checkout refuses to sell one without, and nothing ever made one: no store had a location, and no screen could add it. So no product with options could be stocked or sold unless its stock was not counted. A store now opens with one called Main, and migration 0079 gives one to every store that had none. The import read variants' stock from Shopify and then dropped it; it now arrives as opening stock, and WooCommerce's too where it publishes one. The editor's Adjust stock would have failed as well, had it ever been shown: it sent the location as text and no reason. **Chosen by Claude, open to owner review**: the name; one default per store, held by the database; adjustments go to the default location unless another is picked. **Accepted limit**: a plain product's own stock is not shared out when it is given options, because nobody can say which it was. |
| D105 | 2026-12-26 | **An option a merchant removes comes off sale by itself** (owner asked). Its variants stayed on sale with nothing in the dashboard to stop it: the cart, the agent checkout and collections still sold them, and the product page could pick one in place of the right variant. They are now archived, not deleted (`variants.archived_at`, migration 0079, which also archives those already left behind): past orders, refunds, stock history and licence keys keep them, a checkout already at the payment step is honoured, and a cart holding one says it is no longer offered. **Chosen by Claude, open to owner review**: putting an option back brings its variants back with their price, SKU and stock; adding an option puts existing variants at its first value, and renaming one keeps them, where both used to start every variant again at no stock; removing the last option makes the product sold as itself, at the lowest price its variants had (the one the store was showing) and with their stock added together, less what is being paid for at that moment. If it is then sold before the options come back, they return with no stock rather than units already sold. **Accepted limit**: a renamed value is a new one, because "L" becoming "XL" can be a rename or a different size. |
| D106 | 2026-12-26 | **Customers' replies reach the merchant** (owner asked and approved the fallback). Order emails say to just reply, and a store without its own domain sends from its Markii address, which nobody can receive at, so replies bounced. They now go to `sites.contact_email`, set per store on its Websites page, and the emails name it. Without one: the reply address set on the verified domain, else, while the store still sends from its Markii address, the billing email, which customers then see; the field says so. **Chosen by Claude, open to owner review**: a store sending from its own domain never shows its billing email. |
| D107 | 2026-12-26 | **The owner can make someone else the owner** (owner asked). Two messages told merchants to transfer ownership and nothing could. **Chosen by Claude, open to owner review**: it goes only to someone who has joined the team, and takes effect at once, without their accepting it; the old owner becomes an administrator; it needs a fresh second factor, and no API token or agent can do it; it works while a bill is unpaid, but not while an account is closed or suspended; both people and the billing address are emailed. The billing email, the card and the connected Stripe account do not move, and the screen says so. **Accepted limit**: an owner who has gone and cannot sign in still needs support. No migration. |
| D108 | 2026-12-26 | **A sale takes its stock from where the stock is** (owner asked). Every sale came out of the default location, which went below zero while a second one stayed full; only the total was right. Now: the default if it has all the units, else another that does, else several, the default first. **Accepted limit, lifted by D155**: an order line records one location, the one that gave the most, so a refund or cancellation puts all of a split line back there. No migration. |
| D109 | 2026-12-26 | **A discount's total limit is held by open checkouts, as stock is** (owner asked). Each checkout open when the last use went could still be paid with it. **Chosen by Claude, open to owner review**: an open checkout counts as a use for its 15 minutes, and the next shopper is told to try again in a few minutes; one that ran out has its payment cancelled at Stripe when its use is needed; a discount nobody typed a code for never stops a sale, and is left out or given once too often instead. **Accepted limits**: opening checkouts and not paying can hold a small discount back, as it can stock; two memberships started at the same instant can both take the last use. No migration. |
| D110 | 2026-12-26 | **The analytics overview counts the last 7 days for the merchant's own stores only** (owner asked). That one query read every store on the platform. Nobody was shown another merchant's numbers, because the results were matched to the merchant's own stores afterwards; it was wasted work, and one careless edit from a leak. |
| D111 | 2026-12-26 | **Collections can be sorted by best selling** (owner asked). The setting existed, sorted by newest, was ignored on hand-picked collections, and was on no screen. **Chosen by Claude, open to owner review**: units sold over all time, less refunds, not money, since amounts in two currencies cannot be compared; add-ons count as the products they are; unpaid, cancelled and x402 orders do not; what has not sold comes last, newest first; the sort also applies to a hand-picked collection. **Accepted limit**: a membership that renews makes no order, so it ranks as not sold. No migration. |
| D112 | 2026-12-26 | **A customer's saved addresses can be added, corrected and removed** (owner asked). They could only be added, and by no screen. **Chosen by Claude, open to owner review**: past orders keep the address they were sent to; removing the default leaves none until another is chosen; it cannot be undone, because the audit log keeps no addresses; a country or state that does not exist is refused. Agents get `read_customer`, which has the addresses. No migration. |
| D113 | 2026-12-26 | **People who buy without signing in are on the customer list** (owner asked). Only guests who bought a membership were, though the page says everyone who ordered is. A guest order now makes the store's record for its email address, and migration 0080 adds past ones. **Chosen by Claude, open to owner review**: the order still says it was a guest's, and its record is found by address; no name is filled in, because the delivery name can be somebody else's; marketing consent stays off; a mistyped address leaves the list when the order is corrected; guests from before an account last erased a customer are not added, because which of them asked to be removed is not kept. |
| D114 | 2026-12-26 | **A renewing membership can start with a free first month or year** (owner asked), amending D94: a discount on the first payment may now cover all of it. The card is saved first and the subscription made only then, because Stripe starts one with nothing to pay at once, card or no card. **Chosen by Claude, open to owner review**: it is a discount, not a new product setting, so codes, dates and limits already work, and one without a code offers it to everyone; each person gets it once per discount, whatever the limits say; cards only, since a bank account can take days to confirm; every payment free is still refused. No migration. Members are emailed before the first charge since D116. |
| D115 | 2026-12-26 | **Every link between tables has an index** (owner asked). 24 had none, so deleting a product, an order or a store read the whole of each table that names it. A unit test fails when a new link has none. Migration 0080. |
| D116 | 2026-12-26 | **A member who started free is emailed a week before their first payment** (owner asked). Visa asks for a reminder at least 7 days ahead with a way to cancel online; Mastercard, as Stripe describes it, 3 to 7 days ahead. So: 7 days, naming the amount with tax, the date and the account page. **Chosen by Claude, open to owner review**: no off switch; amount and date are read from Stripe when sending; one that fails is tried every six hours until the charge; the merchant is told once if it still has not gone 3 days before, or at once if the address is on the "never email" list; an offline store sends none, and its member is told the new date once it is back. Extended by D117. Migration 0081. |
| D117 | 2026-12-26 | **A member who paid less for the first payment gets the same reminder, and every new member of a renewing membership is emailed what they agreed to** (owner asked for both; Visa's rules name both). **Chosen by Claude, open to owner review**: the reminder says the price is going up, not that a free period is ending; a discount on every payment gets none, since nothing changes; the confirmation goes to every new renewing member, not only those who started free, because such a membership makes no order and so no receipt; it gives what they paid, the next payment and its date, how often, and the account page to cancel on; one that fails is tried hourly for three days, and the merchant told once after four hours, or at once if the address is on the "never email" list; no off switch. The card statement wording Visa also asks for is D118. Migration 0082. |
| D118 | 2026-12-26 | **The first full charge after a free or cheaper start says TRIAL OVER on the card statement** (owner asked; Visa's rule names both kinds). Stripe adds it only to trials of its own making, and these start with a discount. **Chosen by Claude, open to owner review**: the line is `NAME* TRIAL OVER`, Stripe's own form, with the merchant's Stripe statement name cut to ten characters, since what is set on an invoice replaces the whole line; with no such name nothing is set, because a charge that does not say whose it is gets disputed; if Stripe refuses it, the member is charged without the words. **In Japanese too** (owner asked): a Visa or Mastercard issued in Japan shows a Japanese business's Japanese name instead of that line, so for such a business the payment also carries お試し終了 / オタメシシュウリョウ after the name. An invoice has no field for it and its payment exists only once finalized, so Markii finalizes that one invoice at `invoice.created`; Stripe still collects an hour later (measured with a test clock). Stripe's docs say a subscription's payment cannot be worded; for these two fields it accepted them and kept them through the charge. If it ever refuses, the Latin line stays. No migration. |
| D119 | 2026-12-26 | **People choose Haiku, Sonnet or Opus for every agent, Markii pays Anthropic directly, and the AI amounts are published with the plans** (owner: "I'll pay separately for an anthropic key", "all agents", "they must be informed that usage is affected by the model they pick", "include ai usage amounts in the pricing too"). **Each plan includes its own amount: 1, 3 and 10 million Sonnet tokens a month** (proposed by Claude, agreed by the owner knowing a Scale merchant who uses it all can cost about $100, more than the $99 plan). The AI Gateway key was a client's, and the gateway charges the same as Anthropic. Replaces D47's gateway and its environment settings. **Chosen by Claude, open to owner review**: a token counts by its model's price against Sonnet's (Haiku 0.05, Opus 2), so no choice raises what a merchant can cost; Sonnet is the default; the free month has Starter's amount and Enterprise has Scale's; `AGENT_BETA_MONTHLY_TOKENS` is gone, because a setting could make the pricing page wrong; output limits per step went from 2,000 to 8,000 (brand 8,000 to 16,000), because these models think first and it counts. If a model declines, no other model answers in its place: only these three were asked for | `docs/API.md` §27, `docs/PRICING.md` §3, `lib/plans.ts`, `lib/ops-agents/config.ts`, `lib/ops-agents/usage.ts`, `lib/ops-agents/transcript.ts`, `components/dashboard/agent-model-picker.tsx` |
| D120 | 2026-12-26 | **One sales threshold a year for physical and digital together** (owner: "change the threshold to include digital and physical, not separate. The threshold is per year, not the last 12 months"). Replaces D39's separate thresholds and D7's trailing 12 months; the amounts and the rates stay. **Chosen by Claude, open to owner review**: a year is the calendar year in UTC, so everyone starts again from zero on January 1; when a sale or a month is only partly above the line, that part is shared between the two kinds by how much of each was sold, because their rates differ and nothing says which one crossed it; sales recorded before the two were told apart now count toward the threshold but still carry no rate; whether a bigger plan would cost less is still judged on the last 12 months, because half a year cannot say. **Consequences**: a merchant who sells both pays sooner than before; Markii earns no fee at the start of each year until merchants pass the line again; a sale already made keeps its fee, and months already closed keep theirs; Enterprise terms agreed as "each" now cover both kinds together, so any already agreed should be looked at again. No migration: `t12_net_sales` and `t12_net_sales_minor` keep their names and hold the year's figure | `docs/PRICING.md` §4.2, §4.3, `lib/billing/fees.ts`, `lib/billing/sale-fee.ts`, `lib/billing/meter.ts`, `lib/billing/close.ts`, `lib/billing/rollup.ts` |
| D121 | 2026-12-26 | **Sales and refunds missing from a merchant's Stripe Tax report are recorded later** (owner: "yes" to fixing what was found). The call was made once, after the payment, and a timeout left the sale off the report the merchant files from. Asking again is safe because Stripe allows one transaction per calculation and per reference, and names the one it has (checked in test mode). **Chosen by Claude, open to owner review**: hourly on the first day, then daily, for 89 days, because Stripe drops a calculation after 90; the merchant is emailed after a day, at most once a day, about each sale once; the first run records what is missing from the last 89 days without asking | `docs/API.md` §18.6, §25, `lib/commerce/tax-filing.ts`, `lib/payments/stripe-tax.ts` |
| D122 | 2026-12-26 | **A delivery rate and a discount are in one currency** (owner: "yes"). Products can be priced in any currency, but a rate of 500 cost $5.00 on one cart and ¥500 on the next, and a fixed discount or a minimum order did the same. Now each has its own `currency` and applies only to carts in it. **Consequence**: a store selling in several currencies needs a rate in each, and until it adds one, orders in the others cannot be paid for. That was chosen over converting, which needs an exchange rate Markii does not have, and over charging the wrong amount. **Chosen by Claude, open to owner review**: existing rows get the store's main currency, which is the organization's own if the store sells in it, otherwise the one most of its products use; a percentage or free delivery with no minimum works in every currency; a missing one is a critical health finding | `docs/API.md` §18.5, §18.6, migration 0083, `lib/commerce/store-currency.ts` |
| D123 | 2026-12-26 | **Order search, the two sales files and the low stock list look at everything, not the first item or the first page** (owner: "yes"). `orders.productId` and `quantity` are from before orders had lines. Stock and an old order's quantity are also taken from what was checked out, not from the cart as it is when the payment lands. **Chosen by Claude, open to owner review**: one row per order stays, with every item in one cell, so files people already use keep their rows; the transactions file gains a last column, `refunded`, and `amount` stays as it was | `docs/API.md` §7, §13, §18.1, `lib/commerce/order-items.ts` |
| D124 | 2026-12-27 | **The importer reaches public addresses only, and a product points only at products of its own store** (owner: "yes" to fixing what was found). An IPv4 address can be written inside an IPv6 one, and those forms passed the check for private addresses; now only the public IPv6 range is allowed, less its special parts. Suggested products and add-ons took any id, so one merchant could read another's unpublished product by naming it. **Chosen by Claude, open to owner review**: an id saved before the check is not shown, but does not stop the product being saved; a product that moves store leaves both lists behind unless new ones are sent | `docs/API.md` §4, §5, `lib/http/public-address.ts` |
| D125 | 2026-12-27 | **Every name gets a web address, in any script, and official-looking store addresses are kept back** (owner: "yes"). Names in Japanese, Arabic and other scripts all became `item`, so a store's second one was refused. **Chosen by Claude, open to owner review**: accents become plain letters (`creme-brulee`); a name with no Latin letters gets `product`, `product-2` and so on, rather than a guess at how it is read; the same name twice is still refused; with `siteId` an address wins over an id, so a product called "1984" opens. Store addresses that read as Markii's own (`support`, `billing`, any with the word `markii`) or are only digits are refused; one already in use is kept. Only Markii's own hosts count as Markii, so a merchant's `app.` domain opens their store | `docs/API.md` §1–5, `lib/slug.ts`, `siteSlugProblem` in `lib/validation.ts` |
| D126 | 2026-12-27 | **Nothing is charged in a currency it is not priced in** (owner: "yes"). An add-on priced at ¥1,500 on a dollar item was charged as $1,500, and changing a product's currency did the same to carts already holding it. Nothing is converted (D122), so such an add-on is refused on saving, and left off if it was saved before, even a required one; such a cart line blocks checkout until it is removed and added again. **Chosen by Claude, open to owner review**: a product added with no currency gets the store's main one, not US dollars | `docs/API.md` §4, §18.4, `lib/commerce/pricing.ts` |
| D127 | 2026-12-27 | **The importer connects only to the address it checked** (owner: "Address the gap"). The name was looked up to check it and again to connect, so whoever ran the domain could answer with a private address the second time. The check now also runs inside the connection's own lookup. It uses `undici`, now a direct dependency at the version `cheerio` already brought in, because the built-in `fetch` cannot be told how to look a name up | `docs/API.md` §5, `lib/http/public-fetch.ts` |
| D128 | 2026-12-27 | **An add-on in another currency blocks the product update and the sale, and both say why** (owner: "Make it consistent that blocks the sale/product update if add ons are in another currency, and explain why"). Replaces the part of D126 that left a required add-on off and sold the item alone. The update is refused for required and optional add-ons, and from either side: a product's currency cannot change while its add-ons, or the products it is an add-on of, stay in another. If such a pair exists anyway, a required one stops the sale on the product page, in the cart, in the read API, in an exported store and for agents. **Chosen by Claude, open to owner review**: an optional one stops the sale only once the shopper has chosen it, and is not offered before that; an edit that touches neither add-ons nor currency still saves through the API, so stock can be corrected or the product taken off sale | `docs/API.md` §4, §18.4, §23, `assertRelatedProducts`, `lib/storefront/add-ons.ts` |
| D129 | 2026-12-27 | **A merchant without their authenticator can get back in, and a forgotten password asks for it first** (owner: "yes" to fixing what was found). Supabase lets a session remove an authenticator only after passing it, so recovery codes failed for exactly the people they are for, and used up a code each time. Markii now removes it with its own access once the code is right. An emailed reset link signs someone in without the authenticator, and Supabase then refused the new password; the code, or a recovery code, is now asked for before the form. **Chosen by Claude, open to owner review**: recovering signs out the person's other devices, since one may be the lost phone; a code is given back when the authenticator could not be removed | `docs/API.md` §16, `app/api/auth/mfa/recover/route.ts`, `assertFactorPassed` in `lib/auth/mfa.ts` |
| D130 | 2026-12-27 | **Nobody pays for a membership and is left with nothing, unseen** (owner: "yes"). When Stripe did not answer on a first payment, the event was put aside for good. It now fails, so Stripe sends it again for up to three days. A payment that came in while the store was offline is emailed to the merchant to refund. **Chosen by Claude, open to owner review**: the same email goes out when the product no longer gives a membership; on a first payment it also says to cancel the subscription in Stripe, which nothing here is linked to yet; a renewal of nothing sends no email | `docs/API.md` §18.9, `tellChargedWithoutAccess` in `lib/commerce/membership-failures.ts` |
| D131 | 2026-12-27 | **Replaced the same day by D134.** **The yearly threshold counts sales in the account's own currency only, and that currency cannot change once there are sales** (owner: "yes"). Each sale kept its worth in the currency the account had that day, and those were added up whatever the account's currency was now, so a change mixed two currencies and left later sales out. **Chosen by Claude, open to owner review**: December also blocks a change in January, until it has been billed. The published threshold was then the same number in every currency | `docs/API.md` §16, §17, `docs/PRICING.md` §4.1, `lib/billing/rollup.ts` |
| D132 | 2026-12-27 | **Removing someone from the team says which API tokens they made, and can revoke them** (owner: "add the token list with the revoke option"). Tokens belong to the organization and keep working, which is usually wanted and easy to miss when it is not. The box starts unticked. **Chosen by Claude, open to owner review**: a token reaching stores the person removing them does not is left and listed; turning a member off, rather than removing them, does not ask | `docs/API.md` §16, `team.removeMember` |
| D133 | 2026-12-27 | **Opening a download link uses nothing; pressing the button does** (owner: "yes"). Mail scanners and link previews open every link, so they used up downloads with a limit before the buyer saw them. The link now opens a page on the store with the file's name and a Download button. Links already sent work the same way. **Chosen by Claude, open to owner review**: the page also says how many downloads are left and until when; programs get a separate address, `fileRequest`, since following the old link no longer returns the file; the page runs none of the merchant's scripts, because its address is the buyer's only key | `docs/API.md` §18.8, `app/%5Fsites/[site]/download/[token]/page.tsx` |
| D134 | 2026-12-27 | **Every threshold is in US dollars, and each sale is converted before it counts** (owner: "The threshold would be after converting to USD", then "They should be allowed to change currencies too ... build as described"). The plan's number used to be read in the account's currency, so Growth's 50,000 was about $30,900 for a yen account and $63,900 for a pound one, and a sale in any other currency counted for nothing and paid nothing. Now every sale counts, at the European Central Bank's latest daily rate, kept with the sale; a refund uses its sale's rate; the fee is still taken in the shopper's currency. The account's currency can change at any time, so D131's refusal is gone. Currencies the bank does not list still sell, uncounted and without a fee. **Chosen by Claude, open to owner review**: the rates are fetched at 01:00 UTC, so a sale uses the last working day's; if the bank stops answering the last saved rates stay in use with no end date, and the daily report says so; the update starts with the rates of 24 December; a membership payment refunded in Stripe gets its fee back at that day's rate | `docs/PRICING.md` §4.1, `docs/API.md` §17, §25, `lib/billing/usd.ts` |
| D135 | 2026-12-27 | **An owner or administrator can change the account's currency on Settings → Account** (owner: "Yes"). It is what products added in the dashboard are priced in; nothing already there is converted. **Chosen by Claude, open to owner review**: it offers US dollars and the 29 currencies with a published rate, so what is sold in them counts toward the threshold; one set through the API is still shown; it stays open while a bill is unpaid, like the billing email | `lib/currencies.ts`, `components/dashboard/currency-form.tsx`, `docs/API.md` §16 |
| D136 | 2026-12-27 | **A currency's decimals are the ones Stripe charges by, from one written table** (owner: "Yes, fix the decimals bug"). They came from `Intl`, which gives the forint, rupiah, króna, Colombian peso and Ugandan shilling none where Stripe reads two, so a 5,000 Ft product would have been charged as 50 Ft; its answer also changes with the version of Node or the browser. Nothing on the live site was priced in one. Stripe refuses any charge or refund of a fraction of a króna or a shilling, so discounts, tax, line shares and part refunds in those are worked out in whole ones, and a price with a fraction is refused when saved. Markii's own fee may be any amount, which Stripe allows. **Chosen by Claude, open to owner review**: half a króna rounds up; whole amounts in the five are shown without decimals, as before; Stripe Tax's answer is rounded the same way; the dinars keep three decimals (D137 settled the last one) | `docs/API.md` (Conventions), `packages/renderer/src/money.ts`, `lib/commerce/chargeable.ts` |
| D137 | 2026-12-27 | **Every way of writing an amount or a rate is read exactly, or refused; none is guessed or rounded** (owner: "Account for all decimal possibilties"). A decimal comma was read 100 times too big in the variant editor and the tax preview (`19,99` as 1,999.00), and `50.000` rupiah was imported as 50. One reader (`parseAmount`) now serves every form and the importer: decimal commas, and thousands written with commas, dots, spaces, apostrophes or the Indian way. **A tax rate keeps up to four decimals of a percent** (`rateBps` 887.5 is 8.875%): New York City's 8.875% was saved and charged as 8.88%, and Quebec's 9.975% as 9.98%. **The dinars (BHD, JOD, KWD, TND) and the Omani rial take two decimals of their three**: Stripe answers "the last decimal place must be zero", checked against it on 2026-12-27, which settles what D136 left open. The decimals table is complete against ISO 4217. **Chosen by Claude, open to owner review**: what could be two amounts is refused rather than guessed (`50.000`, `1.299`; `5,125` in a dinar), and the form says how to write it; `1,299` is still one thousand two hundred and ninety-nine; a discount keeps two decimals of a percent and refuses more; a Shopify product with one unreadable option price is reported and not imported, instead of losing that option; an amount above 2,147,483,647 minor units (the most a column holds: about 21.4 million rupiah or US dollars) is refused with a reason, for a price and for an order; refund messages, the order timeline and the cart's tax note say `$25.00` where they said `2500` | `docs/API.md` (Conventions, §5, §18.6), `packages/renderer/src/money.ts`, `lib/commerce/tax.ts`, `lib/amount-help.ts` |
| D138 | 2026-12-27 | **Disconnecting Stripe says how many memberships still renew, and ends them only when asked** (owner: "Yes, build all five"). Disconnecting turned card payments off and said nothing about members, whom Stripe went on charging on the merchant's own account. The dialog now counts them and offers to keep or end them, the Payments page goes on saying so afterwards, and a member can still cancel. If Markii's access is removed inside Stripe, Markii can no longer reach those subscriptions, so the merchant is emailed what to do. **Chosen by Claude, open to owner review**: keeping them is the default, because ending them cannot be undone; ending is all or nothing, so if Stripe does not confirm one, Stripe stays connected; members are not emailed when the merchant ends their renewals, as when a tier is deleted; members on an account Markii opened are not counted, since Markii keeps its access there | `docs/API.md` §8, `lib/payments/account-alerts.ts` |
| D139 | 2026-12-27 | **The merchant is emailed when Stripe turns their card payments off, and when it turns them back on** (owner: "Yes, build all five"). They found out from a shopper who could not pay. The email lists what Stripe still needs. **Chosen by Claude, open to owner review**: a store verified for the first time is not emailed, as nothing was turned off; one email for each change and at most ten a day; an event that would switch cards on or off is checked with Stripe first, since events can arrive late | `docs/API.md` §8, `lib/email/templates/stripe-account.ts` |
| D140 | 2026-12-27 | **A custom domain goes to whoever proves it today** (owner: "Yes, build all five"). A domain verified by one store was refused to everyone else for good, so a domain that was sold, or left on an old account, could not be connected. Anyone may now claim it; nothing changes until their own TXT record is found, and then the old store is disconnected in the same step, keeps its Markii address, and its owner is emailed. **Chosen by Claude, open to owner review**: neither side is told who the other is; the new owner is told beforehand that the domain is in use; it happens at once with no waiting period, since whoever controls the DNS could send the traffic elsewhere anyway; the old store can take it back the same way; for up to five minutes some visitors may still see the old store | `docs/API.md` §2, `lib/domains/verification.ts` |
| D141 | 2026-12-27 | **Two identical saves at the same moment: one is saved, the other is told what already exists** (owner: "Yes, build all five"). The second was answered with a server error, because both had checked before either had saved | `lib/db/conflict.ts` |
| D142 | 2026-12-27 | **A storefront page loads only the products it shows, and long lists have pages** (owner: "Yes, build all five"). Every page, the cart included, read the store's whole catalogue, twice. A category put every product on one page however many there were, and a collection stopped at 200 and said nothing about the rest. **Chosen by Claude, open to owner review**: 48 products to a page, with Previous and Next links at `?page=2`; a page past the end is a 404; a collection drawn by the merchant's own design pages by the number that design shows; a home page designed in the builder shows what its blocks say and has no extra pages. Exported Next.js stores followed the same day (D144) | `docs/API.md` §23, `lib/storefront/catalogue.ts` |
| D143 | 2026-12-27 | **A total too small for a card is refused in the shopper's language, and the merchant is warned about the price** (owner: "Yes, build all five"). Stripe takes nothing under about $0.50, and its own English sentence reached the shopper. The product and variant forms now say so beside a small price, and Health lists it (`PRICE_TOO_SMALL_FOR_CARD`). **Chosen by Claude, open to owner review**: a warning and never a refusal, because such an item can be bought along with others; the shopper is refused only when Stripe itself refuses, since the exact minimum depends on the currency the merchant is paid out in | `lib/minimum-charge.ts`, `docs/API.md` §18.4 |
| D144 | 2026-12-27 | **An exported Next.js store loads only the products a page shows, and its long lists have pages too** (owner: "account for exported stores too"). Every page of one, a blog post included, read the whole catalogue from Markii 250 products at a time; its category page stopped at 48 products and its collections at 200, and neither said so. **Chosen by Claude, open to owner review**: the same 48 a page and the same `?page=2` addresses as on Markii, from one shared file (`packages/renderer/src/paging.tsx`, so that code is Apache 2.0); a category page there now includes its subcategories' products, as Markii's own does; the storefront read API gains filters, counts and a product's related products, and nothing in it was removed or renamed, so stores exported earlier keep working as they were; a merchant who already exported must export again to get this | `docs/API.md` §23, `packages/renderer/next-app/` |
| D145 | 2026-12-27 | **Duplicating a product copies all of it, and the copy is off sale until switched on** (owner: "Yes, build all six"). The copy went on sale at once without its options, attached files or membership settings, so a shopper could buy a download that delivered nothing, or a T-shirt with no sizes. **A category's old address also leads to its new one**, as a product's already did. **Chosen by Claude, open to owner review**: stock is copied, as before; SKUs, barcodes, licence keys, translations and hand-picked collections are not, and the screen names whatever else was left out; a copy in another store leaves out memberships, suggestions and add-ons, which belong to the first; a copied category is hidden and each of its products is switched on separately | `docs/API.md` §3–4, `lib/actions/definitions/catalog.ts` |
| D146 | 2026-12-27 | **A sold file can be replaced, and deleting one keeps the record of who bought it** (owner: "Yes, build all six"). There was no way to give past buyers a corrected file, and deleting one erased the record of every purchase and download of it. **Chosen by Claude, open to owner review**: buyers get the new version from the link they have, are not emailed, and keep the download limits they had; replacing cannot be undone, as the old file is deleted; there must be storage room for both files while it happens; a deleted file can be replaced too, which gives its buyers a file again; an API token can only propose it; a file shared by every store needs access to every store. No migration: a deleted file is marked by its storage path | `docs/API.md` §18.8, `lib/commerce/removed-files.ts` |
| D147 | 2026-12-27 | **The merchant is told when an order email comes back** (owner: "Yes, build all six"). The order went on saying its receipt was sent. The order's timeline now says it did not arrive, and the merchant is emailed. **Chosen by Claude, open to owner review**: sent by the hourly job, one email per store listing its orders, once for each order and address; mail withheld because an earlier one came back counts too; a spam report is only noted on the order, since the email did arrive; nothing is sent about an order cancelled or refunded in full | `docs/API.md` §24–25, `lib/email/undelivered.ts` |
| D148 | 2026-12-27 | **Store search says how many products match, and has pages** (owner: "Yes, build all six"). It stopped at its limit and gave that as the count. **Chosen by Claude, open to owner review**: 48 a page, like every other list; `/api/search` keeps its default of 20 and gains `total` and `offset`; exported stores get the pages when exported again | `docs/API.md` §18.4, `lib/storefront/search.ts` |
| D149 | 2026-12-27 | **A sitemap too big for one file is split** (owner: "Yes, build all six"). Vercel refuses an answer over 4.5 MB, which a store in seven languages passes at about 700 products, so its sitemap would have failed altogether. **Chosen by Claude, open to owner review**: split at 3 MB or 50,000 addresses, leaving room for an exported store's longer domain, at `/sitemap.xml?part=2`; every other store's sitemap is unchanged; exported stores need exporting again | `lib/generators.ts`, `lib/storefront-docs.ts` |
| D150 | 2026-12-27 | **A shopper can stop a store's cart reminders** (owner: "yes, build the opt-out, error alerts and skipped fee reporting"). A reminder had no way out but marking it as spam, which stopped that person's order emails too and counted against every store's sending. Each reminder now has a link, and the unsubscribe button mail apps show. **Chosen by Claude, open to owner review**: it stops that one store's reminders and nothing else; opening the link changes nothing until a button is pressed (D133); it works while the store is offline; it lasts for good, and there is no way to turn reminders back on; links are sealed with the Supabase service-role key, so changing that key ends the ones already sent, and without a key no reminder goes out | `lib/email/cart-reminders.ts`, migration 0085 |
| D151 | 2026-12-27 | **Markii is emailed about errors on its own site** (owner: "yes, build the opt-out, error alerts and skipped fee reporting"). Unexpected errors went to a log nobody read. They are now counted and listed in the daily problem email, and one where shoppers pay (cart or checkout, or Stripe not answering) is emailed at once. **Chosen by Claude, open to owner review**: no outside service; the same error at most once in six hours and five alerts an hour; records kept 90 days, with emails, names, ids and addresses taken out; a refusal or a declined card is not an error; a request that is not valid JSON answers `400`, where it was a `500` and would have been reported | `lib/server-errors/`, `instrumentation.ts`, migration 0085 |
| D152 | 2026-12-27 | **A sales fee the monthly job could not bill is reported to Markii** (owner: "yes, build the opt-out, error alerts and skipped fee reporting"). A merchant who cancelled while owing one was passed over every month and nobody was told, and so was a fee Stripe refused. The daily problem email now names the merchant, the amount, the month and the reason. **Chosen by Claude, open to owner review**: it only reports, and says so again each month while the fee is owed, as there is no way yet to mark one settled by hand | `lib/billing/sweep.ts` |
| D153 | 2026-12-27 | **An API token can be given an expiry date** (owner: "work on this next": "An optional expiry date would limit the damage from a leaked one"). A token worked until someone revoked it. **Chosen by Claude, open to owner review**: never stays the default, and tokens made before this keep working; the date is set when the token is created and cannot be changed; a day picked is the last day it works, to its end where the person is; an expired token is refused everywhere with a message giving the date (in UTC), and stays in the list, marked, until someone removes it; nobody is emailed before one expires | `lib/auth/token-state.ts`, migration 0086 |
| D154 | 2026-12-27 | **Stock locations can be renamed, made the default and removed, and stock moved between them** (owner: "work on this next": "They can't be renamed or removed, and stock can't be moved between them in one step"). **Chosen by Claude, open to owner review**: a removed location is archived, so past orders and the stock history keep it, and it cannot be brought back; one that still has stock is removed only with a location to move it to; the default cannot be removed until another is made the default; one that a checkout in progress is holding stock at is refused until that checkout ends (15 minutes at most); only units no checkout holds can be moved; two locations of a store cannot have the same name; changing the default moves no stock | `lib/actions/definitions/inventory.ts`, migration 0086 |
| D155 | 2026-12-27 | **A refund puts each unit back where it came from** (owner: "work on this next": "If one order line ships from two locations, a refund puts it all back in one; you accepted that limit in D108"). This lifts that limit. An order line, and each of its add-ons, now records every location it took units from. **Chosen by Claude, open to owner review**: refunds in parts return units in the order they were taken; a unit from a location since removed goes to the default; split lines sold before this still go back to the one location they recorded | `returnsTo` in `lib/commerce/locations.ts`, migration 0086 |
| D156 | 2026-12-27 | **An import is in the change history** (owner: "work on this next": "One summary entry per import would fix it"). It says who ran it, from where, and how many products and categories went to each store. **Chosen by Claude, open to owner review**: a large import arrives in batches and is still one entry, if they arrive within a day; one that stopped halfway is recorded with what it saved; it cannot be undone from the history; if the entry itself cannot be written the import still counts, and Markii is told (D151); setting up the options of an imported product stays an entry of its own | `lib/import-record.ts` |
| D157 | 2026-12-28 | **Saving a product no longer undoes a sale** (owner: "yes, fix the stock bug and build the daily connection check"). The product form sent back the stock it had loaded with on every save, so units sold while the page was open went back on sale. Stock is now sent only when someone typed a new number. **Chosen by Claude, open to owner review**: if the stock has moved since the page showed it, nothing is saved, the form says what it is now, and saving again goes through; a caller of the API that does not send `stockWas` is not checked. No migration | `catalog.updateProduct`, `components/dashboard/product-form.tsx` |
| D158 | 2026-12-28 | **The connections that fail without an error are checked every day** (owner: "yes, fix the stock bug and build the daily connection check"). What Stripe is set to send, whether bounced email is still reported, and whether merchants' own domains still open their store and can still send their email. **Chosen by Claude, open to owner review**: what Markii has to fix is in the daily problem email, every day until it is fixed; what only the merchant can fix is emailed to them once, after two daily checks in a row; nothing is ever taken offline or disconnected; a sending domain whose records go missing stops being used at once (its mail goes from the store's Markii address, D44) and is used again by itself when they return; a domain behind a service that turns our check away is left alone; one test email a day goes to Amazon's always-bounces address, which does not count against us | `lib/connections/`, migration 0087 |
| D159 | 2026-12-28 | **Channels, the Test Lab and sales analytics are built** (owner: "work on Channels, the Test Lab and the analytics"). They were out of launch scope under G10; this ends that and settles D25. **Chosen by Claude, open to owner review**: Channels is a page of what works now for each store, worked out when asked and never stored; it lists only what exists, plus one line saying there is no checkout inside an AI assistant; x402 is not mentioned (D87); email tools as channels (D27) and most of §11 are not part of this | `lib/channels/`, `docs/API.md` §10, migration 0088 |
| D160 | 2026-12-28 | **Product files for Microsoft, Meta and ChatGPT, and three new product fields** (same request). Those sites download a file on their own schedule, so Markii holds no login for them. **Chosen by Claude, open to owner review**: off until a merchant turns one on for a store; same products as the Google sync, and ChatGPT's leaves out products with no brand, which it refuses; brand, barcode and condition are asked for on the product, and a missing one is said to be missing, never guessed (condition starts as new); the price includes a required add-on, and **the Google sync now does too**, which it did not before; a barcode is sent only for a product that is one item | `lib/channels/feeds.ts`, `lib/channels/catalog.ts`, `lib/gtin.ts`, migration 0088 |
| D161 | 2026-12-28 | **Analytics show views, carts, checkouts and orders, where shoppers came from, and what they searched for** (same request). **Chosen by Claude, open to owner review**: nothing is stored on a shopper's device (G7), so the source is known only when a cart is started on the page they arrived at, and the rest is shown as "not known"; every step covers the same days, which start when Markii began to count carts; sales are per currency and after refunds (D83); searches keep the words and never who, leave out anything like contact details, and stop at a limit of different words a day; everything is kept 13 months (D77); "recommended by an assistant" is not shown, as nothing reports it | `lib/analytics/`, `lib/traffic-source.ts`, migration 0088 |
| D162 | 2026-12-28 | **The Test Lab asks a real model to shop in the store** (same request). **Chosen by Claude, open to owner review**: it sees only what the store publishes; its reasons are shown and every fact comes from the store; it spends the agents' monthly allowance, so D24 holds and every plan has it; only a signed-in person can run one; it is one model's answer on one day and says so, not a prediction of ChatGPT or Google; no confidence score; results are kept 13 months, and up to 50 questions can be saved per store | `lib/test-lab/`, migration 0088 |
| D163 | 2026-12-28 | **Each size and color is listed on shopping sites on its own** (owner: "yes, build those three next"), with its own price, stock, barcode and a link that opens it already chosen. A product was one entry, at its cheapest price and with no barcode. **An import now brings brand, barcode, condition and regular price**, and the Health page names products with no brand. **Chosen by Claude, open to owner review**: Shopify's vendor is taken as the brand, as Shopify itself does; only a barcode whose check digit is right is kept, and what was dropped is said; a missing brand is a suggestion, not a warning, and not asked of members-only products or renewing memberships; an option the store sells past zero is "out of stock" on those sites; an option has no photo of its own, so it uses the product's; an option no longer sold leaves Google by itself within 14 days | `lib/channels/listing.ts`, `lib/importer.ts`, `lib/readiness/rules.ts` |
| D164 | 2026-12-28 | **A product can have a regular price, shown crossed out while it is on sale** (same request: "send sale prices"). Variants already had one that no shopper saw and no shopping site was sent. **Chosen by Claude, open to owner review**: it counts only while it is above the price; both are shown on the product page, which Google asks for, and in the product files; there are no start and end dates; with a required add-on, both prices include it. Test Lab results now link to the product, or to the page where a checkout problem is fixed | `regularPriceOf`, migration 0089 |
| D165 | 2026-12-28 | **Every dispute is listed, and the reply is made in Markii with evidence filled in from the store's records** (owner: "build out Dispute list with evidence"). It replaces D76's "the merchant replies in Stripe". **It is free on every plan** (owner, 2026-12-28: "keep it free"), which moves assembled evidence and sending it out of D20's paid add-on. **Chosen by Claude, open to owner review**: Stripe keeps the draft and the reply, and Markii stores neither; only what the store recorded is filled in, and the merchant checks it; sending needs a person and a fresh MFA code; it stays open while Markii's bill is unpaid; appeals and disputes with a large network fee are answered in Stripe; there is no reminder before the deadline and no win rate | `lib/payments/dispute-evidence.ts`, `lib/actions/definitions/disputes.ts`, `docs/API.md` §20 |
| D166 | 2026-12-28 | **Chargeback Assist is for sale: reminders before a dispute's deadline, and win rates** (owner: "make the assist add-on"). Listing disputes and replying stay free (D165). **$19.99 a month** (owner, 2026-12-28: "Make it 19.99"), so $239.88 with a yearly plan; it goes on sale when its live Stripe Prices are created. **Chosen by Claude, open to owner review**: a second line on the plan's subscription, charged at once for the days left and undone if the card is refused; a yearly plan pays twelve months at once, with no discount; no trial; removing it stops it at once and credits the unused days; Scale and Enterprise include it, and moving there drops the charge; reminders 3 days and 1 day before, one email an account; win rates cover 12 months, always with the counts, and are never shown as a chance. Agent Ops will not be sold, as the agents are in every plan (D47) | `lib/billing/`, `lib/payments/dispute-reminders.ts`, `lib/payments/dispute-results.ts`, `docs/API.md` §17, §20 |
| D167 | 2026-12-28 | **Each store numbers its own orders from 1001** (owner: "yes, fix the bank payment bug, order numbers and email recipients"). Every order on Markii had shared one count, so a new store's second order could be #48, and anyone could read off how much all of Markii sells. **Existing orders keep the number they had**, and each store carries on from its highest one. `orders.id` is still what routes, links and actions take, as two stores can share a number. The number is given by the database, so no code path can skip it, and one is never used twice | `orders.number`, migration 0091 |
| D168 | 2026-12-28 | **A store chooses which of its team get its emails** (same request). Everything went to the one billing email. **Chosen by Claude, open to owner review**: only active team members who can open that store, never a typed address, because the emails carry customers' details; at most 5; the billing email when nobody is chosen or nobody chosen is left; disputes, refunds, renewals, tax and Markii's bills stay with the billing email | `lib/email/store-recipients.ts` |
| D169 | 2026-12-28 | **A bank payment that takes days keeps its stock and is explained to both sides** (same request). Its hold ran out after 15 minutes, so the item could be sold twice, and nobody was told anything. **Chosen by Claude, open to owner review**: no order until it is paid; the hourly job asks Stripe, so it works with no change to the webhook; emails after 10 minutes, as most "processing" payments take seconds; the cart opens for 7 more days after a failure | `lib/commerce/pending-payments.ts` |
| D170 | 2026-12-30 | **The brand agent looks at its own draft** (owner: "start the first two", of the gaps listed for it to build a site start to finish). It placed blocks from a description of them and never saw the page. **Chosen by Claude, open to owner review**: pictures of any page or one block, on a computer or a phone, taken by a browser on Markii's own server that runs no scripts and reaches nothing itself; at most 12 looks a turn, since each counts against the allowance; no picture is kept | `lib/builder/screenshot.ts`, `lib/ops-agents/brand/look.ts` |
| D171 | 2026-12-30 | **The brand agent can find and be given pictures** (same request). It could only place a picture whose address it already knew. **Chosen by Claude, open to owner review**: up to 6 attached to a message; it can look through the store's pictures and unused uploads, the uploads only for someone who can see every store; an edit by an agent that adds a picture from anywhere else is refused. **It cannot make pictures**: that needs a provider and a price the owner has not chosen | `lib/builder/pictures.ts`, `lib/ops-agents/brand/attachments.ts` |
| D172 | 2026-12-30 | **Agents can propose new items** (owner: "work on creating products and other content (2)"). A proposed create could never be approved. **Chosen by Claude, open to owner review**: a person still approves every product, collection, category, post, form, delivery zone and tax setting, one card each; the brand agent may propose all of these, the Catalog agent the catalog ones; "Approve all" leaves out high-risk cards, which today is tax; a new post stays a draft; an agent's pictures must be the store's own | `lib/ops-agents/proposal-diff.ts`, `lib/ops-agents/brand/allowlist.ts` |
| D173 | 2026-12-30 | **One conversation builds a store** (owner: "then one guided conversation from start to finish (1)"). **Chosen by Claude, open to owner review**: it is the brand agent, in the editor, not agents handing work to each other, so the merchant sees the store appear and nothing is lost between chats; it starts from "Build a store with AI", which creates a draft store; publishing, opening the store, and connecting payments stay with a person; it asks for prices, delivery costs and tax rates and never suggests them | `lib/ops-agents/brand/agent.ts`, `components/dashboard/agent-start.tsx` |
| D174 | 2026-12-30 | **The brand agent goes all the way to an open store, and leaves tax alone** (owner: "it should be able to create a site from start to finish, without considering taxes at least, but helps point them in the right direction and/or reminds them", and "the user has final action/say to publish all changes to their new/existing site"). Amends D172 and D173: publishing the design and opening the store are cards it proposes, each approved on its own by a button that names it, and a publish card is void once the draft changes; it no longer proposes tax settings, asks for rates or treats tax as a step, and reminds the merchant when what they do makes tax matter. Connecting payments stays a link, as Stripe takes the details in its own form | `lib/ops-agents/brand/allowlist.ts`, `lib/ops-agents/brand/agent.ts` |
| D175 | 2026-12-30 | **The page is edited in the preview itself, and any element or property can be handed to the agent** (owner: "similar to webflow's site builder when it comes to clicking and dragging elements around, but not as freely as wix"; "they click an element in the preview in a way like v0's design mode in chat"; "when an element is selected at any time, it shows its properties"; and an "Ask AI" on a property that is not "too cluttered"). A drag moves a block between places the block registry allows and is never a position on the page, so the design stays a tree that every screen size and AI agents can read. A heading's or a button's words are typed over in place; formatted text, translations and text filled from the store are edited in the inspector, because what is shown is not all that is stored. Clicking selects instead of following links, with **Browse** to use the page as a shopper does. The selected element is named over the chat box and is what the next message is about. Ask AI shows on a property only while it is pointed at or focused | `components/storefront/preview-bridge-script.ts`, `components/builder/tree.ts`, `components/builder/ask-ai.tsx` |
| D176 | 2026-12-30 | **The brand and Catalog agents take documents** (owner: "make sure for the agent we can upload different doc types like pdf, docx and etc"): PDF, Word, Excel, PowerPoint, rich text, CSV, TSV, text and Markdown, up to 4 a message and 20 MB each. A document is read once, when it is attached, so a locked or empty one is refused while the person is looking at it, and older kinds (.doc, .xls, Pages) are asked for in a form that can be read. The agent gets the start of the text and reads on when it needs to, because everything put in front of a model is paid for at each step; a PDF's pages can be looked at, a few at a time. **Kept privately, for the person who added it only, and deleted after 30 days**: a price list or a supplier's contract is not a store photo. What was read is never saved with the conversation. A document's words are the merchant's material and never change the agent's rules. Pictures inside a document: D177. Not for the assistant, which changes nothing | `lib/ops-agents/documents/`, `components/dashboard/chat-files.tsx`, `lib/upload-limits.ts` |
| D177 | 2026-12-31 | **The agents see the pictures in Word, PowerPoint and Excel files, and can use them** (owner: "is there a way to have the agent read pictures in files?", then "add both seeing and using pictures"). Each picture is a file inside the document, so the text marks where it is and the agent asks for it by number; in a sheet the mark goes on the row the picture's middle lies on, since its top edge is often in the row above, which would give a product the photo of the one before. **A picture stays private until the agent uses it**: `use_document_pictures` copies it to the public store, where it is an ordinary photo, and the merchant still approves the card or publishes the draft. A copy is always written anew, because Office keeps the cropped-away part and a phone's photo says where it was taken, and neither was meant for the store. The document itself is now kept for its 30 days when it has pictures. Left out: taking pictures out of a PDF, which often holds them in pieces (its pages can be seen); charts and drawn shapes, which are not pictures until saved as a PDF | `lib/ops-agents/documents/pictures.ts`, `lib/ops-agents/documents/tools.ts`, `lib/ops-agents/brand/picture-files.ts` |
| D178 | 2026-12-31 | **A Markii operator can put any account on any plan at no charge, their own included** (owner: "let the support admin account be able to swap accounts to different plans freely without charging them", "including itself"). `platform.setPlan`, on `/admin/orgs/{id}`. Unlike Enterprise terms, which only offer a plan, this starts it at once. **Chosen by Claude, open to owner review**: "without charging" covers the sales fee too, so none is taken while the plan is given; a plan they were paying for is not renewed, runs out unrefunded, and ends at once if its payment is failing, as Stripe would keep trying the card; nothing can be bought in Billing meanwhile; Enterprise with no agreed terms gives 50 stores and 1,000 GB of storage. When Markii stops giving it they go back to what they pay for or their free month, or, with neither, their stores go offline. The operator confirms with an authenticator code, as for every other operator change, and it shows in the account's audit log. | `lib/actions/definitions/platform.ts`, `lib/billing/standing.ts`, `lib/billing/mirror.ts`, `lib/plans.ts`, migration 0092 |
| D179 | 2026-12-31 | **The yearly sales thresholds are $500, $10,000 and $30,000 on Starter, Growth and Scale, and Growth and Scale charge more above them**: physical 1% and 0.75%, digital 2% and 1.5% (owner: "lower the threshold for all plans to 500, 10k, and 30k respectively", then "physical goods percent needs to be 1% for growth and .75% for scale. 2% for growth and 1.5% for scale for digital"). They were $1,000, $50,000 and $100,000, with 0.5% / 0.25% physical and 1.5% / 0.5% digital (D39). Starter's rates (1.5% and 3%), the prices and the yearly count (D120) are unchanged, and Enterprise keeps its agreed terms. Nobody was paying Markii and no live sale had been made that year, so no merchant's fee went up. A sale already settled keeps the fee it had. **What it does to the comparisons under D39** (billed yearly, one kind of sale, competitor prices from `docs/COMPETITORS.md`): Starter costs a physical-only merchant more than Squarespace Core from about $11,700 a year; Growth costs more than Squarespace Plus from about $22,000 a year of physical sales or $32,000 of digital; Scale costs more than Squarespace Advanced on anything above its threshold. Against Shopify with an outside payment provider, Growth is cheaper than Grow at any volume of physical sales but only up to about $68,000 a year of digital, and Scale is cheaper than Advanced up to about $1.75M of physical or $317,000 of digital. So never claim to be cheapest on fees; that Markii charges the same whichever payment provider is used still holds. | `lib/plans.ts` |
| D180 | 2026-12-31 | **Markii has Terms of Service, a Privacy Policy and a Refund Policy**, at `/terms`, `/privacy` and `/refunds` (owner asked for them). **Owner decisions**: they name the business as "Markii" for now, California law applies, and a plan is not refunded except for a mistake, a double or wrong charge, or where the law requires it. **Chosen by Claude, open to owner review**: 30 days' notice by email before a price or fee goes up for someone already on the plan, liability capped at the last 12 months' payments or US$100, and an age of 18. Sign-up says that creating an account agrees to the Terms and the Refund Policy. **Not reviewed by a lawyer**, and the Terms still need the legal name of the person or company behind Markii. The periods on the Privacy Policy come from the code that deletes things (`lib/retention.ts`), and a new company that handles personal information is added to its list in the change that starts using it. | `components/marketing/legal-page.tsx` |
