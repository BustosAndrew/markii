import "server-only";

import { NoAnswerError, stripeFetch } from "../http/outbound";
import { EVIDENCE_FIELDS, FILE_FIELDS, isFile, type Evidence, type EvidenceField } from "./dispute-evidence";
import { invoiceForPayment } from "./reversed-sales";

/**
 * A dispute as Stripe holds it, and the reply to it (§20, D165).
 *
 * **Everything is on the merchant's own account**, where the payment is. Stripe
 * keeps the draft as well as the reply, so Markii stores neither: there is one
 * copy, a draft started in Stripe is the same draft, and a customer's details are
 * not written down twice.
 *
 * Checked against Stripe's test mode on 2026-12-28: a file survives a refused
 * request, can be named again in the same dispute and never in another, and a
 * second reply is refused.
 */

const API = "https://api.stripe.com/v1";
const FILES = "https://files.stripe.com/v1/files";
/** Matches the version the webhook endpoints send; reasoning in `lib/billing/stripe-billing.ts`. */
const API_VERSION = "2026-07-29.dahlia";

export type EvidenceFile = { id: string; name: string; sizeBytes: number };

export type LiveDispute = {
  status: string;
  reason: string;
  evidenceDueAt: Date | null;
  /** A draft was saved, here or in Stripe. What Stripe fills in by itself does not count. */
  drafted: boolean;
  replied: boolean;
  /** The deadline has gone by, so the bank may not look at a reply. */
  pastDue: boolean;
  evidence: Evidence;
  files: Partial<Record<EvidenceField, EvidenceFile>>;
  billing: { name: string | null; email: string | null; address: string | null };
};

type Refused = { ok: false; reason: string; /** Stripe did not say no; it did not say. */ unknown?: boolean };

type StripeFile = { id: string; purpose?: string; filename?: string | null; title?: string | null; size?: number };
type StripeError = { error?: { message?: string; code?: string } };
type RawDispute = StripeError & {
  id?: string;
  status?: string;
  reason?: string;
  evidence?: Record<string, unknown>;
  evidence_details?: { due_by?: number | null; has_evidence?: boolean; past_due?: boolean; submission_count?: number };
  charge?: { billing_details?: { name?: string | null; email?: string | null; address?: Record<string, string | null> | null } } | string | null;
};

function headers(account: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
    "Stripe-Version": API_VERSION,
    "Stripe-Account": account,
    ...extra,
  };
}

const NOT_CONFIGURED: Refused = { ok: false, reason: "Markii has no Stripe credentials configured." };

/** Runs one call, so that no answer is told apart from a refusal everywhere below. */
async function ask<T extends StripeError>(call: () => Promise<Response>): Promise<{ ok: true; json: T } | Refused> {
  if (!process.env.STRIPE_SECRET_KEY) return NOT_CONFIGURED;
  try {
    const res = await call();
    const json = (await res.json().catch(() => ({}))) as T;
    if (res.ok) return { ok: true, json };
    return { ok: false, reason: json.error?.message ?? `Stripe returned ${res.status}.`, unknown: res.status >= 500 };
  } catch (e) {
    if (!(e instanceof NoAnswerError)) throw e;
    return { ok: false, unknown: true, reason: e.message };
  }
}

const file = (f: StripeFile): EvidenceFile => ({ id: f.id, name: f.filename || f.title || "File", sizeBytes: f.size ?? 0 });

export async function readLiveDispute(account: string, disputeId: string): Promise<{ ok: true; dispute: LiveDispute } | Refused> {
  const expand = new URLSearchParams([
    ...FILE_FIELDS.map((f): [string, string] => ["expand[]", `evidence.${f}`]),
    ["expand[]", "charge"],
  ]);
  const read = await ask<RawDispute>(() =>
    stripeFetch(`${API}/disputes/${encodeURIComponent(disputeId)}?${expand}`, { headers: headers(account) }),
  );
  if (!read.ok) return read;
  const d = read.json;
  const details = d.evidence_details ?? {};
  const evidence: Evidence = {};
  const files: LiveDispute["files"] = {};
  for (const f of EVIDENCE_FIELDS) {
    const value = d.evidence?.[f];
    if (!isFile(f)) {
      if (typeof value === "string" && value) evidence[f] = value;
    } else if (value) {
      files[f] = typeof value === "string" ? { id: value, name: "File", sizeBytes: 0 } : file(value as StripeFile);
      evidence[f] = files[f].id;
    }
  }
  const who = typeof d.charge === "object" ? d.charge?.billing_details : null;
  const a = who?.address ?? {};
  const place = [a.line1, a.line2, a.city, [a.state, a.postal_code].filter(Boolean).join(" "), a.country].filter(Boolean).join(", ");
  return {
    ok: true,
    dispute: {
      status: d.status ?? "",
      reason: d.reason ?? "general",
      evidenceDueAt: details.due_by ? new Date(details.due_by * 1000) : null,
      drafted: Boolean(details.has_evidence),
      replied: (details.submission_count ?? 0) > 0,
      pastDue: Boolean(details.past_due),
      evidence,
      files,
      billing: { name: who?.name ?? null, email: who?.email ?? null, address: place || null },
    },
  };
}

/**
 * Saves the draft, or sends the reply. A blank value clears a field.
 *
 * **`submit` is always said.** Left out, Stripe takes it as true and the draft goes
 * to the bank, which takes one reply and no corrections. That is also why this
 * carries no idempotency key: Stripe refuses a second reply by itself.
 */
export async function writeEvidence(input: {
  account: string;
  disputeId: string;
  evidence: Evidence;
  submit: boolean;
}): Promise<{ ok: true; status: string } | Refused> {
  const body = new URLSearchParams({ submit: String(input.submit) });
  for (const [field, value] of Object.entries(input.evidence)) body.set(`evidence[${field}]`, value);
  const sent = await ask<RawDispute>(() =>
    stripeFetch(`${API}/disputes/${encodeURIComponent(input.disputeId)}`, {
      method: "POST",
      headers: headers(input.account, { "content-type": "application/x-www-form-urlencoded" }),
      body: body.toString(),
    }),
  );
  if (!sent.ok) return sent;
  return sent.json.status ? { ok: true, status: sent.json.status } : { ok: false, unknown: true, reason: "Stripe's answer could not be read." };
}

/** Puts a file on the merchant's account, for a reply to name. */
export async function uploadEvidenceFile(
  account: string,
  upload: { name: string; type: string; bytes: ArrayBuffer },
): Promise<{ ok: true; file: EvidenceFile } | Refused> {
  const form = new FormData();
  form.set("purpose", "dispute_evidence");
  form.set("file", new Blob([upload.bytes], { type: upload.type }), upload.name);
  const sent = await ask<StripeFile & StripeError>(() =>
    stripeFetch(FILES, { method: "POST", headers: headers(account), body: form }),
  );
  return sent.ok ? { ok: true, file: file(sent.json) } : sent;
}

/** Null when it is not a file for a dispute on this account. */
export async function readEvidenceFile(account: string, id: string): Promise<{ ok: true; file: EvidenceFile | null } | Refused> {
  const read = await ask<StripeFile & StripeError>(() =>
    stripeFetch(`${API}/files/${encodeURIComponent(id)}`, { headers: headers(account) }),
  );
  if (!read.ok) return read.unknown ? read : { ok: true, file: null };
  return { ok: true, file: read.json.purpose === "dispute_evidence" ? file(read.json) : null };
}

/** The subscription a membership payment was for. Null when it was not one, or Stripe did not say. */
export async function subscriptionForPayment(account: string, paymentIntentId: string): Promise<string | null> {
  try {
    const invoiceId = await invoiceForPayment(account, paymentIntentId);
    if (!invoiceId) return null;
    const read = await ask<StripeError & { parent?: { subscription_details?: { subscription?: string | { id?: string } | null } | null } | null }>(() =>
      stripeFetch(`${API}/invoices/${encodeURIComponent(invoiceId)}`, { headers: headers(account) }),
    );
    const sub = read.ok ? read.json.parent?.subscription_details?.subscription : null;
    return (typeof sub === "string" ? sub : sub?.id) ?? null;
  } catch {
    return null;
  }
}
