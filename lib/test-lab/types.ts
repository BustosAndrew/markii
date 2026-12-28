/**
 * What a Test Lab run is and what it answers with (D162). Pure: the schema, the
 * screens and the run share it.
 */

/** Who is shopping. The keys are stored on scenarios and runs, so rename the words, never a key. */
export const SHOPPERS = {
  everyday: { name: "Everyday shopper", about: "Wants something that fits, at a fair price.", brief: "You are helping someone shop for themselves. They want something that clearly fits what they asked for, at a fair price." },
  budget: { name: "Budget shopper", about: "Wants the lowest price that does the job.", brief: "You are helping someone who wants the lowest price that does the job. Compare what each option costs before you choose." },
  gift: { name: "Gift buyer", about: "Buying for someone else and unsure of the details.", brief: "You are helping someone buy a gift. They do not know the details of the product and need the store to say who it suits." },
  exacting: { name: "Exacting shopper", about: "Checks materials, sizes and specifications.", brief: "You are helping someone who checks everything: materials, sizes, compatibility, delivery and returns. If the store does not state something they would need, say so." },
} as const;
export type Shopper = keyof typeof SHOPPERS;
export const SHOPPER_KEYS = Object.keys(SHOPPERS) as [Shopper, ...Shopper[]];

export const QUERY_MAX = 300;
export const SCENARIO_NAME_MAX = 80;
export const SCENARIOS_PER_STORE = 50;

export type SeenProduct = {
  id: number;
  name: string;
  url: string;
  priceMinor: number;
  priceMaxMinor: number | null;
  currency: string;
  inStock: boolean;
};

/** Where in the dashboard a problem is put right. The keys are stored with a run, so rename a page, never a key. */
export type Fix = "billing" | "store" | "payments";
export type Blocker = { text: string; fix: Fix | null };

export type TestRunResult = {
  /** What the assistant would tell the shopper. */
  answer: string;
  /** What it did in the store, from Markii's own record of it, not from what it says it did. */
  looked: { searches: { query: string; found: number }[]; productsRead: number; readPages: boolean };
  /** What it would recommend, best first. Name, price and stock are the store's own, never the model's. */
  picked: (SeenProduct & { reason: string })[];
  /** Products it came across and passed over. */
  rejected: (SeenProduct & { reason: string; missing: string[] })[];
  /** What this shopper needed and the store does not say. */
  missing: string[];
  /** Whether the store could take the order. Checked, not asked of the model. */
  checkout: { ready: boolean; blockers: Blocker[] };
  /** False when only the merchant can see the store so far, so no real assistant could do this yet. */
  live: boolean;
};
