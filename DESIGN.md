# Design

<!-- impeccable:design-schema 1 -->

---
name: Markii
description: Restrained, light and dark admin and marketing UI for agentic commerce infrastructure
colors:
  background: "#FAFAFA"
  card: "#FFFFFF"
  card-elevated: "#FCFCFC"
  border: "#E7E7EA"
  border-nav: "#ECECEC"
  hover: "#F3F4F6"
  hover-soft: "#F5F5F7"
  table-hover: "#F8F8F9"
  text-primary: "#16161D"
  text-secondary: "#6B7280"
  text-muted: "#9CA3AF"
  text-disabled: "#C7CBD1"
  brand-primary: "#C9184A"
  brand-hover: "#A4133C"
  brand-pressed: "#800F2F"
  brand-deep: "#590D22"
  brand-mid: "#800F2F"
  brand-rose: "#A4133C"
  brand-bubblegum: "#FF4D6D"
  brand-light: "#FF758F"
  success-bg: "#E8F8F4"
  success: "#0A9396"
  success-text: "#076C6F"
  warning-bg: "#FFF7E5"
  warning: "#EE9B00"
  warning-text: "#8A5600"
  warning-border: "#F6DDA6"
  error-bg: "#FFF0F1"
  error-text: "#C9184A"
  error-border: "#F6C6D1"
  info-bg: "#EEF6FF"
  info: "#3A86FF"
  info-text: "#1A5CC8"
  chart-1: "#C9184A"
  chart-2: "#FF758F"
  chart-3: "#800F2F"
  chart-neutral: "#D1D5DB"
  on-brand: "#FFFFFF"
typography:
  sans:
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif"
  mono:
    fontFamily: "var(--font-geist-mono), ui-monospace, monospace"
  display:
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif"
    fontWeight: 600
    letterSpacing: "-0.02em"
  body:
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  card: "16px"
  control: "12px"
  badge: "999px"
spacing:
  page-x: "24px"
  section-y: "80px"
  card-pad: "24px"
components:
  button-primary:
    backgroundColor: "{colors.brand-primary}"
    textColor: "{colors.on-brand}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  button-primary-hover:
    backgroundColor: "{colors.brand-hover}"
    textColor: "{colors.on-brand}"
  button-secondary:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.control}"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.card}"
---

## Overview

Markii’s visual world is **restrained infrastructure UI**: calm light neutrals with a single rose accent that appears only when it means action, AI/status, or brand identity. The feeling is Vercel / Stripe for agentic commerce — premium, technical, trustworthy — not a consumer shop.

Color strategy: **Restrained** (neutrals + one accent), in light and dark (see *Dark mode*). The logo gradient carries brand emotion; the interface stays quiet so the mark and primary actions read clearly.

Modes: **Persuade** on the marketing landing; **Operate** on the dashboard. Same tokens; different density and whitespace.

## Colors

- **Canvas:** `#FAFAFA` page background. Cards `#FFFFFF`. Elevated surfaces `#FCFCFC`.
- **Structure:** Borders `#E7E7EA` (nav bottom `#ECECEC`). Hovers `#F3F4F6` / `#F5F5F7`.
- **Type:** Primary `#16161D`, secondary `#6B7280`, muted `#9CA3AF`, disabled `#C7CBD1`. A locked field's value is secondary, not disabled: people who may only look still read it.
- **Brand (scarce):** Primary action `#C9184A` → hover `#A4133C` → pressed `#800F2F`. Logo gradient only: `#590D22` → `#FF758F` (and intermediate stops from the visual plan). Do not wash panels or backgrounds in brand pink.
- **Status badges:** success / warning / error / info as in tokens — error text reuses brand rose.
- **Charts:** `#C9184A`, `#FF758F`, `#800F2F`, neutral `#D1D5DB`.

Rule: every time the user sees color, it should mean action, AI, or status.

### Dark mode

Light, Dark and Auto on every page of Markii's own: marketing, sign-in, dashboard, admin (D63). Auto follows the
device and is the default. The hex values in this file are the light ones; both sets live in `app/globals.css`.

- **Use tokens, never a hex or `white`/`black`**, and dark mode needs no further work. A new color token gets a value
  in both blocks. Reach for the `dark:` variant only when a token cannot say it.
- **Brand has two tokens in dark:** the fill (`bg-brand`, `#D61F52`) carries white labels, and text and links
  (`text-brand`, `#FF6B8A`) are lighter to stay readable. The class names pick the right one; in a CSS file use
  `--brand-text` for text.
- **Pairs that flip:** `bg-foreground` takes `text-background`, not white. Dimming behind a dialog is `bg-scrim`. The
  chosen segment of a switch is `bg-raised`. Something dark in both themes is `bg-ink`.
- **What stays light:** example storefronts, store previews, QR codes and the dashboard screenshots.
- **The switch** (`components/theme-switch.tsx`) always shows all three options: the marketing header, its phone menu
  and the footer; the dashboard's top bar and phone menu; the admin rail; sign-in; and Settings → Account.
- **Storefronts never follow it.** A store looks the way its merchant designed it.

## Typography

Geist Sans / Geist Mono (existing Next font setup) for Operate clarity. Hierarchy via weight and size, not decorative display faces. Soft near-black (`#16161D`) over pure black. Mono reserved for protocol snippets, tx hashes, agent user-agents.

## Layout

- Dashboard: fixed sidebar (`#FFFFFF`) + top bar (`#FAFAFA`, bottom border `#ECECEC`, no shadow). Content max-width comfortable for tables; generous page padding.
- Active nav: left (or bottom) border accent `#C9184A` — not a filled pill.
- Marketing: one `max-w-5xl` column with 24px side padding; full-width bands alternate canvas and white, split by `#ECECEC` rules. See *Marketing pages* below.
- Cards 16px radius; avoid card-for-decoration — use cards for interactive/data containers in Operate mode.

## Elevation & Depth

Prefer flat tonal separation over heavy shadow. Allowed shadows only:

- `0 1px 2px rgba(16,24,40,.04)`
- `0 4px 12px rgba(16,24,40,.05)`

No glow, no multi-layer dramatic shadows.

## Shapes

- Cards: 16px
- Buttons / inputs: 12px
- Badges: full pill (`999px`)
- Focus ring on inputs: brand `#C9184A` at ~10% opacity outer ring

## Components

- **Primary button:** solid `#C9184A`, white label.
- **Secondary:** white + `#E7E7EA` border; ghost: transparent + soft hover.
- **Tables:** header `#FCFCFC`, rows white, hover `#F8F8F9`.
- **Badges:** status palette above.
- **AI affordances** (when contracted): typing/stream/status/avatar ring use `#C9184A` — not ChatGPT green.
- **Empty states:** white / `#FAFAFA` / `#16161D` / logo gradient only.
- **Drawer:** use a right-side panel for detail while keeping the parent table or page visible.
- **Tabs:** use restrained segmented tabs for peer views like catalog sections or settings subnavs.
- **Stepper:** use numbered progress steps for ordered flows and setup sequences.
- **Timeline:** use a vertical rail for chronological events with status-colored nodes.
- **Diff card:** use before/after or proposed-change comparisons without implying the change is already applied.
- **Coming soon:** use the honest planned-state empty for any contracted API surface that is not live yet.
- **Preview panes:** sandboxed iframe for storefront HTML; monospace panes for `llms.txt` / `agent.md`.

## Marketing pages

Home, overview, a page for each kind of store (`/sell/*`), features, pricing, and contact. Same tokens as the dashboard, with larger type and
more space. Shared pieces live in `components/marketing/`.

- **Hero:** the product leads, not the logo. Home pairs the headline with an animated example sale
  (`sale-story.tsx`) and overview with a product photo; features and pricing center the headline;
  contact sits beside its form. Where there is a CTA pair, it is one primary and one secondary.
- **The live store:** home's second button and the section below its hero open Milo Studio (`live-store.tsx`), a real
  storefront at its own address, in a new tab. Its lamps do not exist, so it says it is an example on every page, is
  kept out of search engines and takes no payment. `scripts/example-store/` holds its words, stylesheet and 3D
  pictures; `pnpm example:store` rebuilds it. Say what AI did there and nothing more: the pictures were made outside Markii.
- **AI in plain words:** most merchants will never care what an agent reads. Show AI shopping as a
  conversation that ends at a card checkout (`assistant-chat.tsx`). Structured data, `llms.txt`, the
  API, MCP and x402 belong in the "For developers" section of features and nowhere else in the pitch.
- **Type:** headlines are Geist semibold at `-0.04em`, roughly 32–60px by page and viewport; section
  headings are 30–36px at `-0.035em`. Body copy is `foreground` at 75% and small print at 70%, not
  `text-muted`, so it stays readable at length.
- **No decorative underlines.** The red brush stroke under a headline phrase was removed on 2026-12-27 (owner).
- **Link previews:** `app/(platform)/opengraph-image.png` is the picture every shared Markii link shows,
  2400×1260. Logo, headline and figures stay inside the middle square, because some apps crop to one, and
  the file stays under 300 KB, because some skip larger ones.
- **Links:** standalone text links are `brand-primary`, medium weight, with a trailing arrow.
- **Kinds of store:** physical products, digital downloads and paid memberships each have a page under
  `/sell/`, built with `SellPage`: an example shop followed step by step, other options, what Markii
  leaves to the merchant (never drop this one), that kind's own sales fee, and links to the other two.
  `store-types.ts` drives home, the header menu, overview, the footer and those links.
- **Scratch or moving:** "Do you already have an online store?" switches each `/sell` page between opening a
  store and moving one. The choice is in the address: link to `/sell/memberships?store=moving` for the second.
  Every moving tour must say what an import leaves behind.
- **Overview:** one short page with no toggle. It introduces the three kinds, links to both halves of each, and
  lists the steps every store shares. Detail belongs on the `/sell` pages.
- **Example products:** the home hero and the physical products moving tour follow one shop, Milo Studio, and its Milo
  table lamp (Cherry, Olive, Ink). The `/sell` pages follow Elm Street Candles, Harbor Prints and Weeknight
  Kitchen. The rest of home varies the shops (coffee, candles, ceramics, a
  cooking membership) to show the range of sellers. Demos are labeled as examples. The developer
  section's agent view shows output from the real structured-data serializer, and the theme switcher
  reads the real storefront themes.
- **Screenshots:** `screen-*.webp` on features are the real dashboard filled with example data, never
  a mock-up. Retake them when those screens change. On a phone they are cropped to the left side at a
  readable size (`screenshot.tsx`).
- **Imagery:** product and lifestyle photography, except home's two isometric SVG stories in blue
  with brand-pink accents: the hero (`store-animation.tsx`) and delivery (`delivery-animation.tsx`).
- **Plan comparison:** one bordered card split into three columns, not three floating cards, with a
  Monthly / Yearly toggle; on phones, one short table with the plans side by side. All three plan
  buttons match, because Markii recommends none of them. Whole-dollar plan amounts drop the cents
  (`planPrice`). Yearly always shows the actual annual charge beside the monthly
  equivalent. Prices, thresholds, and fees are read from `lib/plans.ts` and the fee engine, never
  typed into a page.
- **Directory and tour rows:** heading on the left, detail on the right, divided by rules. No card
  grid.
- **Features page:** a section menu under the intro scrolls away with the page; the header's Features
  menu does the same job from anywhere, so never pin a second bar beneath it. The builder, orders and AI
  sections lead with a large visual; the rest are compact rows.
- **Features list:** `features.ts` drives the header menu, the section menu and the page. List only what
  merchants can use today; leave unbuilt features out.
- **Header:** a floating white pill with Store types and Features disclosure menus and a Sign in link (in the menu on
  small screens), collapsing to a menu button
  below 1024px, where the full row no longer fits. Escape closes it and returns focus to the button that opened it.
- **Footer:** links in four titled groups (Product, Store types, Account, Help): two columns on phones, four from
  640px, beside the logo from 1024px. A new page's link joins a group.
- **Closing section:** every page except contact ends with `NextStep` — small logo, one
  line written for that page, primary and secondary CTA.
- **Motion:** color transitions, the logo's blink, the slow background drift, and short crossfades in
  the builder example. The home hero is an autoplaying story: a loop of about 13 seconds with a
  pause button and chapter buttons. It runs only while at least 40% is in view, and under reduced motion it stays on a still frame
  until the visitor presses play. The delivery story lower on home follows the same rules, with its
  steps as the buttons; the two are never both half in view. Their labels may fade in; page sections have no entrance animations.

## AI-layer patterns (readiness, channels, test lab)

The PRD directs **reuse** of this visual language — same tokens, same palettes, no redesign.
New surfaces add patterns, not a new look:

- **Readiness score:** single number + five component bars (product data, inventory, policies,
  checkout, protocol coverage). Score band uses the status palette, not a rainbow gradient;
  `#C9184A` for critical, warning amber, success teal. Trend shown as a signed delta, never a
  decorative sparkline without axis context.
- **Severity badges:** Critical → `error-bg`/`error-text`; Warning → `warning-bg`/`warning-text`;
  Opportunity → `info-bg`/`info-text`. Always pair the color with a text label — status is never
  color-only.
- **Channel status:** pill + `status-dot`. `connected` success, `syncing` info, `action_required`
  warning, `error` error, `test_mode` info with an explicit "Test" word, `coming_soon` disabled
  neutral (`#C7CBD1`). Group channels by kind — protocols, marketplaces, feeds, payment rails
  never share a section header.
- **Issue drawer:** right-side drawer (not a modal) so the table stays visible. Evidence rows use
  mono for field names and current values.
- **Steppers:** the 6-step deployment wizard uses a numbered horizontal stepper; completed steps
  get a check, current step brand rose, future steps neutral.
- **Timelines:** order events as a vertical rail with status-colored nodes; timestamps in mono.
- **Tabs:** product detail (Basic Information · Commerce · Agent Data · Channel Preview · Health)
  uses underline tabs with the active underline in `#C9184A`.
- **Environment labeling:** any test/sandbox/demo surface carries a persistent visible badge.
  A global Demo Mode indicator sits in the top bar when demo data is ever introduced. Never rely
  on tone alone to signal "this isn't real".
- **Unmeasured data:** render an em dash with a "not yet measured" label in `text-muted` — never a
  `0`, never a flat placeholder chart.

## v3 patterns (commerce platform)

The palette and tokens above are unchanged. v3 adds four surface families:

**Billing & the threshold meter.** The meter is the most emotionally loaded component in the
product — it tells a merchant what they're about to pay. Use a horizontal progress bar with the
threshold as a labeled marker, filled in `chart-1`, switching to `warning` in the
"approaching" band and `brand-primary` once past. Always render three numbers together: this
year's sales, threshold, and fee accrued. Projections use a dashed/hatched fill and the word
"projected" — never a solid fill implying settled fact. Processor fees appear in a visually
separate row labeled as the provider's, never blended into a Markii total. Before any sale exists,
the meter shows *not yet measured*, not an empty bar at zero. Follow the existing chart tokens for
any accompanying trend or breakdown visuals.

**Commerce surfaces.** Variant matrices use a compact table with sticky option headers and
inline stock counts; out-of-stock reads as text plus `disabled` styling, never color alone.
Order status pairs payment and fulfillment as two distinct badges — merging them hides state.
Exception states (`authorization_failed`, `inventory_changed`) use `error-bg`/`warning-bg` with an
explicit next action. Discount and price fields always show currency; refunds render as negative
amounts in `error-text` with the original alongside.

**The site builder** breaks the dashboard's normal chrome — it's a full-bleed workspace, not a
page in the shell. Canvas sits on `#F3F4F6` so white sections read as the page. Selection outline
is `brand-primary` at 2px; hover outline is 1px at 40% opacity; drop indicators are a 2px
`brand-primary` line with generous hit targets. The layer tree, inspector, and block library use
the standard panel styling. Every drag affordance has a visible focus state and a keyboard path.
Breakpoint switcher, publish state (draft / unpublished changes / published), and version history
live in the top bar; "unpublished changes" is the one persistent state merchants must never lose
track of.

**The ops agent chat panel** is a right-side dock, `surface` on `border`. Proposals render as
inline diff cards — old value struck through in `muted`, new value in `foreground`, affected count
as a badge — with Approve / Reject / Edit as real buttons, never a bare "OK". Executed actions show
a receipt with an Undo affordance and audit link. Streaming uses a subtle `brand-primary` caret;
no typing-dot theater. Errors from tool calls render verbatim in a mono block. Never style an
agent proposal as if it were already applied.

## Do's and Don'ts

**Do**

- Keep 90% of the UI in neutrals.
- Format money from integer cents; show clear empty and error states when `/api` is down.
- Use brand rose for primary CTA, active nav, charts, and status that warrants it.

**Don't**

- Recolor the whole chrome with the logo gradient.
- Hard-code a color on a platform page: it will be wrong in one of the two themes.
- Invent an AI chat UI without an API contract.
- Put secrets (Stripe keys, service-account JSON, channel credentials) in URLs, logs, or
  localStorage — and never echo them back in a GET response.
- Build storefront `_sites` pages or mock `/api` handlers in the frontend track.
- Let x402 or crypto imagery dominate — rails are peers, shown as labeled configuration.
- Show a number, success state, or chart for something the backend never measured.
- Present a projected fee as an amount owed, or blend processor fees into a Markii total.
- Ship a builder interaction that only works with a mouse.
- Render an agent proposal as though it were already applied.
