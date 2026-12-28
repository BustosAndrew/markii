import { ApiError } from "../api";

/**
 * Two saves of the same thing at the same moment (D141).
 *
 * Every action looks for a clash before it writes, and says plainly what clashed.
 * When two run together both look, both find nothing, and the database refuses
 * the second. That refusal used to reach the person as "Something went wrong".
 */

/** What each unique rule means to the person who hit it. One not listed gets the general sentence. */
const WORDS: Record<string, string> = {
  sites_slug_uq: "That store address is already taken.",
  products_site_slug_uq: "Another product on this store already uses that address.",
  products_import_source_uq: "That product has already been imported into this store.",
  categories_site_slug_uq: "Another category on this store already uses that address.",
  collections_site_handle_uq: "Another collection on this store already uses that address.",
  membership_tiers_site_handle_uq: "Another membership tier on this store already uses that handle.",
  customers_site_email_uq: "A customer with that email already exists on this store.",
  discounts_site_code_uq: "That discount code already exists on this store.",
  staff_org_email_uq: "That person is already on the team, or already invited.",
  licence_keys_org_key_uq: "One of those licence keys has already been added.",
  email_identities_domain_uq: "That domain is already set up for sending email.",
  sites_custom_domain_verified_uq: "That domain was connected to another store at the same moment. Check it again.",
  site_documents_site_kind_handle_uq: "Another page on this store already uses that address.",
  site_saved_blocks_site_name_uq: "A saved block with that name already exists.",
  blog_posts_site_handle_uq: "Another post on this store already uses that address.",
  site_forms_site_handle_uq: "Another form on this store already uses that handle.",
  form_blocklist_site_pattern_uq: "That sender is already blocked.",
  site_redirects_site_from_uq: "A redirect from that address already exists.",
  test_scenarios_name_uq: "A saved question with that name already exists on this store.",
  theme_listings_slug_uq: "Another theme already uses that address.",
};

const GENERAL =
  "Someone saved the same thing at the same moment, so this was not saved. Reload the page and check before trying again.";

type PgError = { code?: unknown; constraint_name?: unknown };

/** The unique rule a write broke, or null for any other failure. Drizzle wraps the driver's error, so look at both. */
export function brokenUniqueRule(e: unknown): string | null {
  for (const at of [e, (e as { cause?: unknown } | null)?.cause] as (PgError | null | undefined)[]) {
    if (at?.code === "23505") return typeof at.constraint_name === "string" ? at.constraint_name : "";
  }
  return null;
}

/** The same failure as a refusal that says what already exists; anything else comes back untouched. */
export function asSaveConflict(e: unknown): unknown {
  const rule = brokenUniqueRule(e);
  return rule === null ? e : new ApiError("CONFLICT", 409, WORDS[rule] ?? GENERAL);
}
