/**
 * What becomes of every table when a closed account is erased (D70). `./erase`
 * does it; this says it, and `erasure.test.ts` fails for a table that is not
 * here, so a new one cannot quietly keep a merchant's data for good.
 */

/** Deleted by name, or with the row they hang from (`erasure.test.ts` follows the foreign keys). */
export const ERASED_DIRECTLY = [
  "licenceKeys", "downloadGrants", "blogPosts", "siteDocuments", "orders", "sites", "agentProposals", "agentUsage",
  "agentSessions", "downloadEvents", "digitalAssets", "fileUploads", "emailDeliveries", "emailSuppressions",
  "emailIdentities", "readinessIssueStates", "readinessSnapshots", "dunningNotices", "t12NetSales", "apiTokens", "disputes",
  "integrations", "actionInvocations", "staff", "mfaRecoveryCodes",
] as const;

export const KEPT: Record<string, string> = {
  organizations: "Emptied of every name, address and contact. The records below hang off it.",
  usageRecords: "What was sold, as amounts, for Markii's own fee records. Its order and store references go.",
  feeAssessments: "What Markii charged for a period: its own accounts.",
  themeListings: "Other merchants hold licences for it. Off sale from the day of closing, screenshots removed.",
  themeListingVersions: "The version those merchants bought, which they may still install.",
  themePurchases: "Another merchant's licence, or the record of a sale to this one.",
  stripeWebhookEvents: "Event ids, which stop a replay being acted on twice. The contents are emptied.",
  connectionChecks: "Which domains answered at the last daily check. A closed account's are no longer checked, and go within a week.",
  jobRuns: "Which of Markii's own jobs ran and what failed. Deleted after 90 days.",
  serverErrors: "Unexpected errors, by route, with nothing that names a person or a store. Deleted after 90 days.",
  exchangeRates: "What one dollar buys in each currency. Nobody's data.",
  rateLimitCounters: "Counts under a hash, with nothing personal, swept nightly.",
};
