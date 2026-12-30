/**
 * The assistant's write surface (§27): **empty**, and a unit test holds it so.
 *
 * Kept beside the Catalog agent's allowlist and fed through the same
 * `proposeTools`, so the assistant's tools are built exactly as a proposing
 * agent's are — it simply has nothing to propose. Adding an action here is a
 * product decision with its own review, not a convenience: it is on every page
 * and sees every store, and the two agents that do propose work where the
 * merchant can see the result.
 */
export const ASSISTANT_PROPOSABLE_ACTIONS: readonly string[] = [];
