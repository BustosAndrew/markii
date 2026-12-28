import type { Evidence, EvidenceField } from "../payments/dispute-evidence";
import type { DisputeGroup, DisputeState, ReplyBlock } from "../payments/dispute-state";
import type { DisputeResults as Results } from "../payments/dispute-results";
import { invokeAction } from "./actions";
import { apiFetch } from "./client";
import type { OrderDispute } from "./orders";
import type { Paginated } from "./types";

/** §20. Customers' disputes with their banks, and the one reply each can be given (D165). */

export type DisputeListItem = OrderDispute & {
  /** Null for a membership payment, and for an order whose store was deleted. */
  orderId: number | null;
  /** Show this one; `orderId` is for links (D167). */
  orderNumber: number | null;
  membership: boolean;
  store: { id: number; name: string } | null;
  /** The customer's, from the order. Null for a membership payment. */
  email: string | null;
};

export type DisputesQuery = { group?: DisputeGroup; siteId?: number; page?: number; limit?: number };
/** `counts` ignore `group`, so a tab can show its own. */
export type DisputesResponse = Paginated<DisputeListItem> & { counts: Record<DisputeGroup, number> };

/** Part of Chargeback Assist: `403 ADD_ON_REQUIRED` without it. Never present a rate as a chance of winning. */
export type DisputeResults = Results & { from: string };

export type EvidenceFile = { id: string; name: string; sizeBytes: number };

export type DisputeEvidence = {
  /** Set when Stripe's copy could not be read. Nothing can be saved or sent then. */
  problem: "stripe_not_connected" | "stripe_unavailable" | null;
  /** Why no reply can be sent from here. Null when it can. Words: `REPLY_BLOCKS`. */
  block: ReplyBlock | null;
  /** The deadline has gone by, so the bank may not look at a reply. */
  pastDue: boolean;
  drafted: boolean;
  /** What Stripe holds: the draft, or the reply once sent. A file's value is its id. */
  saved: Evidence;
  files: Partial<Record<EvidenceField, EvidenceFile>>;
  /** What this store's own records say. Offer it; the merchant decides. */
  suggested: Evidence;
  /** What matters for the reason given, in order. Any other field can be sent too. */
  recommended: EvidenceField[];
  whatToShow: string;
};

/** Saves a draft in Stripe. A blank value clears a field; one left out is kept. */
export function saveEvidence(disputeId: string, evidence: Evidence, init?: RequestInit) {
  return invokeAction<{ disputeId: string }>("disputes.saveEvidence", { disputeId, evidence }, init);
}

/** Sends the reply. Once, for good: always ask first. */
export function submitEvidence(disputeId: string, evidence: Evidence, init?: RequestInit) {
  return invokeAction<{ disputeId: string; state: DisputeState }>("disputes.submitEvidence", { disputeId, evidence }, init);
}

/** PDF, JPG or PNG, `MAX_EVIDENCE_BYTES` for all of them together. In no reply until its id is saved or sent. */
export function uploadEvidenceFile(disputeId: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return apiFetch<EvidenceFile>(`/api/disputes/${disputeId}/files`, { method: "POST", body: form });
}
