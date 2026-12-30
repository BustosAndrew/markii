import { CATALOG_PROPOSABLE_ACTIONS } from "../catalog/allowlist";

/**
 * What the brand agent may **propose** (D172), so one conversation can take a
 * store from nothing to open (D173, D174). Shoppers see each of these at once on
 * a live store, so each is a card, and the merchant's approval is what does it:
 * that includes publishing the design and opening the store. Tax, payments,
 * orders, customers and deleting are absent, and `proposeTools` binds every one
 * to the turn's store.
 */
export const BRAND_PROPOSABLE_ACTIONS = [
  ...CATALOG_PROPOSABLE_ACTIONS,
  "blog.createPost",
  "blog.updatePost",
  "forms.createForm",
  "shipping.createZone",
  "shipping.createRate",
  "builder.publish",
  "sites.publish",
] as const;

/**
 * The brand agent's write surface (D51), kept apart from the agent so a unit
 * test can hold it to account without loading the model plumbing.
 *
 * Unlike the Catalog agent's allowlist these **execute** — the owner chose
 * (2026-10-31) to have the agent edit the draft directly while the merchant
 * watches the preview, rather than raise a card per change. What keeps that
 * safe is the set itself: every entry is an `agentExecution: "draft"` action,
 * so nothing here changes what shoppers see. Publishing, discarding, restoring,
 * deleting pages and custom code are absent by construction, and `invokeAction`
 * would refuse them from an agent anyway.
 */
export const BRAND_DRAFT_ACTIONS = [
  "builder.addBlock",
  "builder.insertNodes",
  "builder.insertPreset",
  "builder.removeNodes",
  "builder.moveNode",
  // M7: several moves as one undo step. Saved blocks are the merchant's library and stay theirs.
  "builder.moveNodes",
  "builder.duplicateNode",
  "builder.setProps",
  "builder.setStyles",
  "builder.setTheme",
  "builder.setThemeTokens",
  "builder.createPage",
  "builder.updatePage",
  // M4: templates, regions, data bindings and visibility — still draft-only.
  "builder.customizeTemplate",
  "builder.customizeRegion",
  "builder.setBinding",
  "builder.setVisibility",
  // M6: classes only — custom HTML and CSS are a person's to write, and the registry refuses an agent.
  "builder.setCustomClass",
] as const;
