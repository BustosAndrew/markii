/**
 * The theme marketplace's terms (D54) — what a designer agrees to when they
 * submit a theme, and the licence a buyer gets when they buy or install one.
 *
 * Modelled on how other commerce platforms' theme stores work (owner,
 * 2026-11-30): **a licence covers a set number of stores**, the buyer may
 * customise the theme for those stores but not resell or redistribute it, and
 * the designer keeps ownership. **The designer chooses the licence options and
 * how price scales with them** — one store, several, or all of the buyer's
 * stores (owner, same day). Two commitments are Markii's own: **Markii does
 * not own marketplace themes and does not train AI models on them.**
 *
 * **Versioned, and accepted by version.** `marketplace.submitListing`,
 * `marketplace.buyTheme` and `marketplace.installTheme` each require
 * `acceptTerms: THEME_TERMS_VERSION`, so the audit log records which text each
 * person agreed to. Changing either text means a new version — never an edit
 * in place under the old one.
 *
 * Plain-language terms written by the team, not reviewed by counsel yet (D26,
 * D54). Change them here and nowhere else; the API serves them from this file.
 */

export const THEME_TERMS_VERSION = "2026-11-30";

export const BUYER_LICENSE = `# Markii theme licence

**Version ${THEME_TERMS_VERSION}**

When you buy or install a theme from the Markii theme marketplace, its designer grants you this licence.

## What you may do

- **Use the theme on as many of your stores as your licence covers.** The designer offers the licence options —
  one store, a set number of stores, or all of your stores — each at its own price, and you choose one when you
  buy. Each store you install the theme on takes one place in your licence. A free theme may be installed on
  any of your stores.
- **Customise it** for those stores — colours, fonts, pages, blocks, custom CSS and HTML — as much as you like.
- **Keep using it** on those stores wherever they run, including if you export a store or its storefront from
  Markii and run it yourself.
- **Reuse a place** in your licence for another of your stores if a store it covered is deleted.
- **Buy another licence** to cover more stores.

## What you may not do

- Use a paid theme on more stores than your licences cover.
- Sell, share, sublicense or give away the theme, or a theme file made from it, whether as it is or modified.
- List the theme, or a design substantially based on it, in the Markii marketplace or anywhere else.
- Remove the designer's credit where the theme shows one.

## Ownership

The designer keeps all rights in the theme. This licence gives you the right to use it, not ownership of it.
Markii does not own marketplace themes.

## Payments and refunds

You pay the designer directly, through the designer's own payment account. Markii does not receive the money
and takes no commission. **Purchases are final unless the designer agrees to a refund**; a refund is the
designer's to give. When a purchase is refunded, this licence ends and you must stop using the theme.

## When a theme is removed

If the designer withdraws a theme you bought, you may keep using it and reinstalling the version you bought.
If Markii takes a theme down — for example because someone who owns an image in it asks — it can no longer be
installed, and you may need to replace parts of it.

## Support

Support for a theme, if any, comes from its designer, not from Markii.

## AI

Markii does not use marketplace themes to train AI models. Markii's own assistants may read and edit a theme
installed in your store when you ask them to, as part of working on your store.
`;

export const SELLER_TERMS = `# Selling themes on Markii

**Version ${THEME_TERMS_VERSION}**

By submitting a theme to the Markii theme marketplace, you agree to the following.

## You own it, and you have the rights to it

- You keep all rights in your theme. Markii does not own it and does not acquire any rights in it beyond what
  this section says.
- You confirm that you created the theme or have the right to sell it, and that you have the rights to every
  image, font and other material in it. If someone owns something in your theme, you answer to them for it.

## What you allow Markii to do

You give Markii a non-exclusive, worldwide, royalty-free licence, for as long as the theme is listed and for
buyers afterwards, to:

- store the theme, show it and its previews in the marketplace, and let Markii staff review it;
- deliver it to buyers and install it in their stores, and keep it available to buyers who bought it as this
  page and the buyer licence describe.

**Markii does not use your theme to train AI models.** Markii's own assistants may read and edit a copy of your
theme installed in a buyer's store when that buyer asks them to.

## Pricing and licence options

You choose how your theme is licensed and priced: up to four options, each covering a number of a buyer's
stores — one, a set number, or all of them — at a price you set. Changing your options or prices applies to new
purchases only; a buyer keeps the licence they bought.

## What buyers get

Each buyer gets the Markii theme licence for the option they chose (customise freely; no resale or
redistribution). Free themes may be installed on any of a buyer's stores.

## Getting paid

- Buyers pay you directly, through your own connected Stripe account. **Markii takes no commission** and never
  holds the money.
- Refunds, receipts, chargebacks and any sales taxes on your theme sales are yours to handle, in your own
  Stripe account. A refunded purchase ends that buyer's licence.

## Review and removal

- Markii reviews every theme before it is listed and may decline one, with a note saying why.
- Markii may take a theme down — for example if someone shows they own something in it, or it breaks these
  terms. Once taken down it can no longer be installed by anyone.
- You may withdraw your theme at any time. Buyers who already bought it keep their licence.

## Support

You decide what support, if any, you offer your buyers, and you provide it yourself.
`;
