# Markii — Pricing & Billing Spec

Status: **partly settled.**

- **§3 plan prices — ✅ SIGNED OFF (owner, 2026-08-10).** The three plan prices and both billing
  intervals are final and may be quoted and published. `lib/plans.ts` is their only source; the
  Stripe Prices are provisioned from it by `pnpm stripe:prices`, and `resolvePrice` refuses to bill
  an amount that disagrees with it.
- **§3 threshold schedule — ✅ SIGNED OFF (D39, 2026-08-06).** Thresholds and overage rates. One
  threshold a year for everything sold since D120 (owner, 2026-12-26).
- **Everything else remains PROPOSED**, including add-on prices (§3; except Chargeback Assist's, D166), the 14-day trial (§6), and
  any number not in the plan table. Requires owner sign-off before it is built, quoted, or
  published.

---

## 1. Principles

1. **Cheaper monthly than the incumbents** at every comparable tier — verified against real
   published pricing, not assumed (`docs/COMPETITORS.md`).
2. **No penalty for bringing your own payment provider — ever, on any plan.** This is the core
   differentiator: Shopify charges up to 2% and BigCommerce up to 2% for exactly this, from the
   first sale.
3. **No Markii transaction fee below the threshold.** Below it the only per-sale cost is the
   processor's fee, at cost. The same holds on the merchant's own account and on Markii Payments.
   **Everything sold in the calendar year counts toward one threshold** (D120), physical and digital
   together; each has its own rate above it.
4. **Never mark up processor fees.** Stripe's cut is Stripe's, passed through at cost. Markii's cut
   is separate, named, and visible.
5. **No cliffs and no forced upgrades.** Crossing the threshold applies a fee only to sales above
   the line. BigCommerce force-upgrades the plan at its cap; Markii never changes a merchant's plan
   for them.
6. **No surprises.** A merchant sees where they stand against the threshold continuously, with a
   projection, and each order says what fee it carried and why.
7. **The merchant pays the fee, never the shopper** (D59). It comes out of the payout from a sale
   above the threshold; the price at checkout does not move.

## 2. What the market actually charges

Verified 2026-07-29 from first-party sources — full table in **`docs/COMPETITORS.md`**.

**The market rate for entry-level ecommerce is $29/mo annual (~$39 monthly).** Squarespace Core,
Wix Core, Shopify Basic, and BigCommerce Core all land within a dollar of it. Every one attaches a
catch:

| Platform | $29-tier catch |
|---|---|
| Shopify Basic | **2%** extra unless you use Shopify Payments; **0 staff accounts** |
| BigCommerce Core | **2%** open-provider fee, and a **$30K GMV cap** that force-upgrades you |
| Squarespace Core | 0% on physical goods but **5% on digital/memberships**; ACH 1% uncapped |
| Wix Core | "Basic" ecommerce tier, 50 GB storage cap, 5 collaborators |

Four findings shape the strategy:

1. **The real pain is processor lock-in.** Shopify charges **2% / 1% / 0.6%** for using a provider
   that isn't Shopify Payments — from the first dollar, no threshold — and BigCommerce matches it.
   Squarespace instead tiers its own card rates (2.9% → 2.5%) by plan. All three make the processor
   a pricing lever. A Shopify Basic merchant doing $200K/yr on Stripe pays ~**$4,000/year** for that
   choice alone.
2. **"No transaction fee" is not, by itself, a differentiator.** Squarespace charges 0% on physical
   goods from Core ($29/mo). Messaging built only on fee-free selling reads as parity.
3. **Digital goods are genuinely underserved.** Squarespace taxes digital content and memberships
   at **7% / 5% / 1% / 0%** — a creator pays 5% at $29/mo and must reach **$99/mo** to escape it.
   No competitor prices digital separately. 0% on digital below the threshold is a sharp, narrow,
   verifiable claim with an obvious audience.
4. **Threshold pricing exists, done badly.** BigCommerce caps trailing-12-month GMV at $30K/$100K
   and **force-upgrades** on crossing — validating the trailing-12-month basis while leaving the
   opening wide: a high threshold, a marginal fee, and no forced upgrade.
5. **The headline card rate hides the real cost.** Squarespace's premium-card rate is a flat
   **3.2% on every plan** — it never improves — and ACH is 1% with a $10 cap only at $99/mo, versus
   Stripe's **0.8% capped at $5**. On a $5,000 B2B invoice that is $50 vs $5. Merchants comparing
   platforms see only the headline rate; showing the full stack is both honest and advantageous.
   *Note:* international (+1.5%) and conversion (+1%) surcharges are card-network costs, identical
   on Stripe — Markii must never imply an edge there.

**So the positioning is:** *bring your own payment provider with no platform fee, sell digital goods
without a cut, and never get force-upgraded when you grow.* That attacks where Shopify and
BigCommerce actually extract money and where Squarespace actually hurts creators — rather than
fighting anyone on headline subscription price alone.

## 3. Plan structure — ✅ plan prices SIGNED OFF (owner, 2026-08-10)

Priced against the verified table. The market clusters at $29 annual / $39 monthly for entry
commerce and $79–105 for mid-tier; Markii undercuts both, hardest in the middle.

| | **Starter** | **Growth** | **Scale** |
|---|---|---|---|
| Annual (per mo, billed yearly) | **$15** | **$39** | **$99** |
| Monthly | **$19** | **$49** | **$129** |
| Storefronts | 1 | 3 | 10 |
| Staff seats | **Unlimited** | **Unlimited** | **Unlimited** |
| Media storage | 10 GB | 50 GB | 250 GB |
| Monthly delivery (egress) | 50 GB | 250 GB | 1 TB |
| Abandoned carts kept for up to (D80; the merchant chooses, default 30) | 90 days | 180 days | 365 days |
| AI agents, per month (beta, D119; one allowance shared by the team) | 1M Sonnet tokens | 3M Sonnet tokens | 10M Sonnet tokens |
| **Markii fee threshold** (net sales per calendar year, **physical and digital together**, D120) | $1k | $50k | $100k |
| **Fee above threshold — physical goods** | 1.5% | 0.5% | 0.25% |
| **Fee above threshold — digital goods & memberships** | 3% | 1.5% | 0.5% |
| **Platform fee on any payment provider** | **0%** | **0%** | **0%** |
| Site builder, custom code, agent-native editing | ✅ | ✅ | ✅ |
| **API + MCP access** | ✅ | ✅ | ✅ |
| AI legibility layer (readiness, channels, test lab) | ✅ | ✅ | ✅ |
| Dispute inbox, and replying with evidence (D165) | ✅ | ✅ | ✅ |
| Chargeback Assist add-on | available | available | included |
| Support — first response | 2 business days | 1 business day | 8 business hours |

**Enterprise (D59, owner 2026-12-21): no published price.** Price, threshold, both rates, stores,
storage and how long abandoned carts may be kept are agreed with one merchant and recorded by a Markii operator. Billed monthly. It is the only
plan that may pay the sales fee on a monthly invoice instead of from each sale (§4.6). The pricing
page says "Contact us"; never quote a figure for it.

**At no charge (D178, owner 2026-12-31).** A Markii operator can put any account on any plan for nothing. No plan price and no sales
fee while it lasts; a plan they paid for is not renewed.

**AI use (D119, owner 2026-12-26).** 1, 3 and 10 million Sonnet tokens a month. The free month has Starter's amount, Enterprise has Scale's.
Each model counts by its price, so the same allowance is 20 times as many Haiku tokens or half as many Opus. **What it can cost Markii** for a
merchant who uses all of it, at Anthropic's list prices: $2 to $10 a month on Starter, $6 to $30 on Growth, $20 to $100 on Scale (all input to all
output; up to five times that with Haiku, whose price rises on messages over 100,000 tokens). **The owner accepted that Scale's $99 a month may not
cover it.** Used up, the agents stop until the 1st; nothing is billed. The amounts live in `lib/plans.ts`.

**Add-ons:** Chargeback Assist **$19.99/mo**, or $239.88 a year with a yearly plan (owner, 2026-12-28, D166): built, and on sale once
its live Stripe Prices are created. It is reminders and win rates; replying to a dispute is free on every plan (D165). Extra storefront $9/mo is PROPOSED and not
built. Agent Ops is not sold: the agents are in every plan (D47).
**Media overage:** $0.20/GB stored, $0.12/GB delivered — a modest markup over cost, never a profit
centre (`docs/DECISIONS.md` §G5).
**Not charged today** (2026-10-07): storage is a hard allowance at upload, and delivery is shown
but not billed, because the meter counts bytes authorised rather than delivered. Do not quote
overage pricing as live.

Reasoning behind each number:

- **Starter $15 annual / $19 monthly** undercuts Squarespace Basic ($19/$25) — which also charges a
  **2% store fee and 7% on digital** — and comes in at roughly half the $29 market rate for a
  fee-free commerce tier.
- **Growth $39 annual / $49 monthly** is half of Shopify Grow ($79/$105) and BigCommerce Growth
  ($79/$105), and undercuts Squarespace Plus ($49/$65) while carrying no digital-goods fee.
- **Scale $99 annual / $129 monthly** is one third of Shopify Advanced ($299/$399) and matches
  Squarespace Advanced ($99) at a lower monthly ($129 vs $139).
- **Unlimited seats on every plan.** Squarespace and BigCommerce already do this, so it is clearly
  viable; Shopify (0 / 5 / 15) and Wix (5 / 10 / 100) gate hard. Matching the generous half of the
  market costs little and beats the other half visibly — Shopify Basic includes **zero** staff
  accounts. This correctly kills the per-seat add-on.
- **Full commerce feature set on every plan.** Wix sells "Basic / Standard / Advanced" ecommerce
  and tiers storage; Squarespace withholds 0% digital fees until $99/mo. Refusing to feature-gate
  is a simpler story, easier to keep honest, and removes the most common reason merchants feel
  nickel-and-dimed.
- **API and MCP on every plan.** Squarespace Basic ($19/mo) has no API integrations at all. Gating
  programmatic access would also directly contradict the agent-native architecture — if an agent
  can only operate the store on expensive plans, the product isn't agent-native, it's an upsell.
- **Human support on every plan**, with response *targets* (not contractual SLAs) that scale by
  tier. Severity outranks plan: a Starter merchant with a broken checkout is served before a Scale
  merchant with a styling question (`docs/DECISIONS.md` §G4).
- **Digital goods are priced against the one punitive competitor fee.** Squarespace charges 5% on
  digital goods and memberships at $29/mo and 0% only at $99/mo; Markii charges 3% / 1.5% / 0.5%,
  and only on digital sales above the threshold (D39). It targets a definable audience —
  creators, membership sites, digital-product sellers. *Corrected 2026-10-17: this bullet said "0%
  on digital goods", D1's position, which D39 replaced.*
- **Thresholds are $1k / $50k / $100k, a year for physical and digital together** (D39, D120 —
  *corrected 2026-10-17; this bullet still quoted D1's superseded $150k/$750k/$3M*). They are a
  fee line, not a cap: BigCommerce forces a plan upgrade at $30k/$100k, while above Markii's
  threshold a merchant pays the marginal fee and the upgrade stays their choice. At $1k, Starter's
  line is crossed by essentially every real merchant — D39 records that "no fee until you're big"
  is no longer the claim.
- **Storefront count is the remaining upsell lever** — defensible because each store carries real
  infrastructure cost, unlike seats.

Design intent: the threshold scales with tier, so a growing merchant's cheapest move is always to
**upgrade the plan**, not to pay fees — but unlike BigCommerce, the upgrade is their choice, never
forced.

### Margin check — ✅ done 2026-07-29

Modeled against fetched vendor rates in `docs/DECISIONS.md` §"Unit economics — D2". **The pricing
holds comfortably:** ~$1.60/mo infra cost per Starter merchant at 1,000 merchants (**≈92% gross
margin** on $19/mo), ~$3.20 at 100 merchants (**≈83%**).

Revised upward from the first pass (87% / 69%) after two infrastructure decisions: **Supabase**
replaced Neon and absorbed the previously uncosted file-storage line (files moved to Vercel Blob on
2026-12-24, D62: cheaper to store, dearer to deliver, not yet remodeled), and **email split across SES
(merchant mail) and Resend (platform mail)** kept Resend on its $20 tier while moving bulk volume to
$0.10/1k.

Four consequences that bind the rest of this document:

1. **Below ~200 merchants, fixed costs dominate** (shared database compute is ~$324/mo regardless of
   tenant count). That is a runway question, not a pricing question — do not raise Starter to fix it.
2. **Annual billing is materially cheaper for Markii**, not just discounted for the merchant:
   Stripe's 30¢ fixed fee makes a $19 monthly charge cost ~4.5% of revenue versus ~3.8% annually.
   Push annual harder than a standard "save 20%" nudge.
3. **The AI legibility layer must stay rule-based** on included plans. Live inference per product
   per merchant would exceed every other cost line combined. Metered inference belongs in Agent Test
   Lab and the Agent Ops add-on, where it is separately paid for.
4. **Support, not infrastructure, is the margin risk.** One 15-minute ticket costs roughly 40% of a
   month's Starter revenue — about 3× the entire infra bill. Self-serve onboarding is the margin
   lever.
5. **Markii can never absorb payment processing.** Stripe's fees run 9–70× per-merchant subscription
   revenue (`docs/DECISIONS.md` §D4), and platform-borne chargeback liability would erase decades of
   a merchant's subscription in a single incident. This is the arithmetic behind never being the
   seller or carrying losses — it is a survival constraint, not a preference. Taking the sales fee
   from a payment (§4.6) changes neither. Bounded acquisition promos
   ("first $1,000 in fees on us", ~$29 once) are the only affordable form.

**Media is now gated** (`docs/DECISIONS.md` §G5) — storage *and* egress, since egress is the
expensive half and the digital-goods beachhead makes file delivery a core workload. Two rules follow
from it: serve large files via **signed URLs directly from storage** (proxying through Next.js pays
bandwidth twice), and **do not host video** — offer Mux/Vimeo/YouTube embeds instead.

Quotas assume average consumption, not worst case: a Starter merchant using every gigabyte would
cost ~$5.75/mo against $19 revenue. That is normal hosting economics, but it is an assumption to
**re-check against real usage**, not a proven number.

### Claim discipline

Comparisons are factual claims Markii owns publicly. Every one ships with a verification date,
re-checked quarterly, sourced from the vendor's own page — never from memory and never from an AI
assistant's recollection. `docs/COMPETITORS.md` lists what is currently defensible and what is not.

## 4. The threshold fee engine

### 4.1 What counts — "net sales"

Precision here is a trust issue. Define once, apply everywhere, show the formula in the UI.

```
net_sales = sum(order line item totals)
          + membership renewals (§18.9 — recurring revenue with no order)
          − discounts
          − refunds (credited in the period the refund occurs)
          − chargebacks lost
excludes: taxes, shipping charges, gift-card purchases (counted on redemption),
          tips, test-mode orders, cancelled/failed/unauthorized orders
```

- **Membership renewals count, and they have no order** (decided 2026-08-07). A recurring
  membership is a Stripe subscription on the merchant's own account, so Stripe bills it on its own
  schedule and no checkout happens — there is no order to sum. It is still revenue the merchant
  received, so a renewal writes a `usage_record` with a **null `order_id`** on `invoice.paid`.
  Excluding it would understate the threshold and undercharge Markii; inventing an order to carry it
  would put rows in `orders` that no shopper placed and that every order screen would then have to
  explain. Renewals meter as **digital** (D39), keyed `renewal:{invoiceId}` so a redelivered webhook
  cannot double-count, and on the **tax-excluded** invoice figure like every other line above.

- **Currency:** thresholds are in **US dollars for every account** (D134). Each sale is converted at the European Central
  Bank's latest daily rate when it is recorded; the original amount, the dollars and the rate are all kept, and never
  recomputed. A refund uses its sale's rate. The fee is taken in the currency the shopper paid. A sale in a currency the
  bank publishes no rate for is not counted and carries no fee, and the meter says how many there were.
- **All rails that move real money count** — the merchant's own Stripe account, Markii Payments, and PayPal when it exists. The threshold is
  about merchant size, not which rail they chose. **x402/USDC does not count** (D86): it settled on a test network, so its sales are
  recorded as `test`. It counts like the rest once it moves real money. Charging differently by rail would contradict rail neutrality.
- **Test/sandbox orders never count.** Enforced at write time, not filtered at read time.

### 4.2 Basis — the calendar year, everything together (D120, owner, 2026-12-26)

Net sales of every kind, from January 1 (UTC) to now, against one threshold. Everyone starts from zero
on January 1. A sale, a refund or a lost dispute counts in the year it happens.

- *Replaces* a rolling 12-month window with a separate threshold for physical and for digital.
- *What it costs merchants:* one who sells both reaches the line sooner, because the two are added up.
- *What it costs Markii:* no fee from anyone at the start of each year until they pass the line again.
- *Why the calendar year and not each merchant's own plan year* (chosen by Claude, open to owner
  review): it is the same date for everyone, matches the months already billed, and cannot be reset by
  cancelling and subscribing again.

### 4.3 Fee application — marginal (recommended)

The same formula runs on one sale (§4.6, with that sale as the period) or on a month:

```
year_sales   = net sales of every kind since January 1 (as of period end)
threshold    = plan threshold
period_sales = physical + digital net sales in this billing period

excess_at_end   = max(0, year_sales − threshold)
excess_at_start = max(0, (year_sales − period_sales) − threshold)
billable        = min(period_sales, excess_at_end − excess_at_start)

physical_part = billable × physical period sales / period_sales
digital_part  = billable − physical_part

markii_fee = round_half_even(physical_part × physical_rate)
           + round_half_even(digital_part × digital_rate)
```

`billable` is the portion of *this period's* sales that sits above the line — so the month a
merchant crosses, only the sliver past the threshold is charged, never the whole month and never
retroactively.

**Worked example** (Growth, physical goods: $50k threshold, 0.5%): merchant enters the month at
$30k for the year and sells $60k. `excess_at_end = 40k`, `excess_at_start = 0`, `billable = 40k`, fee =
**$200**. The first $20k of that month is still free. (Corrected 2026-10-17 from D1's $750k / 0.4%
figures, which D39 superseded; `lib/billing/fees.test.ts` reproduces this version.)

**Both kinds** (Growth): $40k physical and $40k digital in the first month is $80k, so $30k is billable,
$15k of each: $75 at 0.5% plus $225 at 1.5%, **$300**. Nothing says which kind crossed the line, so the
part above it is shared out by how much of each was sold.

For scale: the same merchant on **Shopify Grow** using Stripe would pay 1% on *all* $60k — **$600**
that month, every month, with no threshold at all. That contrast is the product.

### 4.4 Adjustments and edge cases

| Case | Handling |
|---|---|
| Refund after a fee was taken | Markii returns the same share of the fee with the refund, including one made in Stripe's own dashboard (§4.6). On a monthly invoice the refund lowers net sales in the period it happens |
| Chargeback lost | Same as refund — reduce net sales and return the fee, in proportion to what the bank took back. ✅ Built 2026-12-22 (`charge.dispute.closed`, `lib/payments/reversed-sales.ts`); nothing moves while a dispute is open |
| Chargeback won | No adjustment (sale stands) |
| Plan upgrade mid-period | New (higher) threshold applies from the change date; prorate the subscription, not the threshold |
| Plan downgrade | New threshold applies at next period start, never retroactively |
| Cancellation | Assess final period on close; no exit fee |
| Trial | Subscription free; **the sales fee still applies**, taken from each card sale above the threshold as on any other day (D59). A merchant doing $1M during a free trial is not free |
| Product class | Every metered event carries `physical` or `digital`, frozen at write time from whether the product delivers a file (§18.8) or confers a membership (§18.9). An add-on is classed by its own product, not by the item it was added to. Reclassifying later must never move money to another rate retroactively |
| Multi-store org | Threshold is **per organization**, aggregated across stores — otherwise splitting stores becomes a fee-avoidance loophole |
| Currency swing | Rate locked when the sale is recorded, stored with it; never retro-recompute |
| Backdated/imported orders | Excluded from metering by default; flag `origin: "imported"` |

### 4.5 Metering implementation

- Write an immutable **usage record** per qualifying order event (sale, refund, chargeback) at the
  moment it happens: `{ orgId, orderId, type, amountMinor, currency, convertedMinor, rate, occurredAt, environment }`.
- Never compute fees from a live join over the orders table — orders mutate, ledgers must not.
- Nightly rollup job maintains the year's sales per org (`t12_net_sales`, named for what it held before D120) for the meter; period close recomputes from
  records (authoritative), and reconciles against the rollup with an alert on drift.
  **Status (2026-08-10):** period close is implemented and now **runs monthly** —
  `GET /api/cron/billing`, `0 3 1 * *`, which closes each finished period and then bills what it
  measured (`docs/API.md` §25, D41). The **nightly rollup is built too** (2026-09-08,
  `lib/billing/rollup.ts`): the meter reads it while it is fresh and sums the records when it is not.
  `reconcileAssessment()` therefore reconciles a closed period against the *records*, and it
  **reports drift without correcting it** — a settled number that silently changes is worse than a
  wrong one somebody can see.
- Every invoice line links to the records that produced it. A merchant asking "why this number"
  gets an exact answer.
- Idempotency keys on every write — Stripe webhooks retry.

### 4.6 Collection — from each sale (D59, 2026-12-22)

**Every plan pays the fee out of the sale that owes it.** Checkout runs §4.3 on the sale itself and
sends the result to Stripe as `application_fee_amount`: Stripe pays Markii its fee and the merchant the
rest, on the merchant's own account. `lib/billing/sale-fee.ts` is the only place it is worked out.

- **Taken from what is known at checkout.** The year's sales are summed live, and the result is
  frozen with the quote. Two checkouts open at once each see the sales before both, so a fee can come
  out slightly low, never high.
- **Zero, and never billed later, when Stripe cannot or should not carry it:** below the threshold; a
  store that is not live; a sale in a currency with no published exchange rate; an x402
  payment; or Stripe refusing the fee, in which case the sale goes through without it.
- **Memberships:** the first payment carries a percentage, rounded down, because Stripe finalises that
  invoice at once. Every renewal gets an exact amount, zero included, while it is still a draft.
- **Refunds and lost disputes** return the same share of the fee. Stripe never returns it by itself on a
  dispute, whatever the outcome, so Markii does.
- **A membership payment has no order to record a refund on**, so one refunded in Stripe comes off net
  sales by itself (`renewal_reversed:{invoiceId}`).
- **The month still closes.** An assessment records `taken_at_sale_minor` and owes only what sales did
  not settle, so no sale is charged twice. For December 2026, the month of the change, that is the fee
  on sales made before it.
- **Enterprise may choose the monthly invoice** (`billing.setFeeCollection`); it applies to sales from
  then on. Leaving Enterprise returns to per-sale by itself.
- **Theme marketplace sales carry no fee** (D54).

## 5. Subscription billing

- **Processor:** Stripe Billing for subscriptions and invoices; Stripe Connect for merchant payments,
  on the merchant's own account or one Markii opens (Markii Payments, D56).
  Markii never holds merchant funds (see `docs/PLAN.md` §3 — money transmission).
- **The sales fee** comes out of each card sale (§4.6). Only an Enterprise merchant who chose monthly
  billing sees it as a line on the Markii invoice.
- **Trial:** 14 days, no card required (PROPOSED). Fee accrual visible but not charged.
- **Dunning (D10, decided 2026-09-14 — `docs/API.md` §17 *Dunning*):** retry schedule, in-app banner, email sequence, then a defined restriction ladder —
  **storefronts stay live** through dunning; restrict dashboard writes and new publishes first.
  Taking a paying merchant's store offline over a failed card is a churn event, not a collection
  strategy. Hard suspension only after the full ladder.
- **Invoices:** downloadable PDF, line-itemized (subscription, add-ons, the sales fee where it is billed monthly, with the GMV
  math shown, credits), plus tax on the subscription itself where applicable.
- **Entitlements:** a single typed `entitlements` object drives every gate (store count, seats,
  add-ons, threshold). Screens check entitlements, never plan names — plans change, capabilities
  are stable.

## 6. Merchant-facing UI

**Billing page** (`/dashboard/billing`):
- Current plan, renewal date, payment method. Invoice history on Enterprise, receipts on every other plan (owner, 2026-12-28).
- **Threshold meter** — the centerpiece. This year's net sales against the plan threshold, a
  projection to period end, and, once past it, fees accrued this period with the formula expanded.
- Explicit separation: Stripe's processing fees are Stripe's, separate from Markii's sales fee. Show
  them side by side so the total cost of a sale is honest.
- **Total-cost calculator** (`docs/COMPETITORS.md`): takes the merchant's real mix — ticket size,
  digital vs physical, card mix, ACH share, international share, annual volume — and shows annual
  cost on Markii versus each competitor, counting the fees the incumbents bury (premium-card rates,
  ACH pricing, digital-goods fees, processor penalties). It must be willing to show cases where
  Markii is *not* cheapest; a calculator that always says "choose us" is marketing, and merchants
  can tell.
- Upgrade prompt when projected fees exceed the price difference to the next tier — recommending the
  cheaper option for the merchant builds more trust than the extra margin is worth.
- Plan comparison, add-on toggles, cancellation with a clear consequence summary.

**Rules:** the meter renders *not yet measured* rather than `0` before any sale exists; never display a projected fee as if it were owed.

**How a fee billed monthly reaches a merchant (implemented; Enterprise, and sales from before D59).** A closed `fee_assessment` becomes a
Stripe **invoice item**, which Stripe pulls onto that merchant's next subscription invoice as a
named line carrying its own arithmetic — the period, the class, the billable slice, the threshold,
and the rate. It is deliberately not a separate invoice: one relationship should produce one
invoice and one dunning path.

Two consequences fall out of that and are enforced rather than assumed
(`assessmentBillable` in `lib/billing/fee-invoice.ts`):

- **A fee needs a subscription to ride on.** An invoice item raised against a customer with no
  active subscription is never billed and never expires — it silently waits and then attaches to
  whatever invoice appears months later. Markii refuses to create one instead.
- **Only a closed period is billed, and only once.** The period in progress stays a projection, and
  the write is idempotent on the assessment id so a retry cannot raise a second charge.

An assessment marked `invoiced` with **no** invoice item is a real and distinct state: the merchant
was under their threshold and owed nothing, so the period is settled rather than left pending
forever.

## 7. Build order

1. Plans, entitlements, Stripe Billing subscription lifecycle, invoices, dunning
2. Usage records written from the order pipeline (before any commerce launch — retrofitting a
   ledger over historical orders is painful and lossy)
3. Rollups, threshold meter UI, projection
4. Period close, fee assessment, invoice lines, adjustment/credit handling
5. ~~Add-on entitlements~~ (Chargeback Assist, D166)

## 8. Open decisions

- All price points, thresholds, and rates in §3 (**blocking**)
- ~~Threshold basis (§4.2)~~ — decided 2026-12-26 (D120)
- Marginal application (§4.3) — confirm recommendation
- Trial length and whether a card is required
- Whether annual plans get threshold credit for prepayment
- ~~Dunning restriction ladder specifics and grace period length~~ — decided 2026-09-14 (D10): 7-day
  grace, growth held at day 7, writes at 14, storefront at 30; emails day 0/7/13
- Whether Starter's single storefront is genuinely enough for the target merchant
