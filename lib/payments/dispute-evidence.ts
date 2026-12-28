import { formatMinor } from "@markii/renderer/money";
import { addressLines } from "../address";
import type { CartAddress } from "../db/schema";

/**
 * What a merchant can send the bank about a disputed payment, which of it matters
 * for the reason given, and what Markii's own records already say (§20, D165).
 *
 * Pure, and safe in the browser. The fields are Stripe's evidence fields and the
 * recommendations are its guidance (docs.stripe.com/disputes/categories, read
 * 2026-12-28). **Nothing here is guessed**: a value is something this store
 * recorded, and one nobody recorded is left blank for the merchant.
 */

type Kind = "text" | "long" | "file";

export const EVIDENCE = {
  product_description: { kind: "long", label: "What was bought", help: "Each item and what it is, as the store described it." },
  customer_name: { kind: "text", label: "Customer's name", help: "" },
  customer_email_address: { kind: "text", label: "Customer's email", help: "" },
  billing_address: { kind: "text", label: "Billing address", help: "" },
  customer_purchase_ip: { kind: "text", label: "Customer's IP address when they paid", help: "Markii does not record this. Fill it in only if you have it from somewhere else." },
  shipping_address: { kind: "text", label: "Delivery address", help: "It helps most when it matches the billing address." },
  shipping_carrier: { kind: "text", label: "Carrier", help: "Such as USPS or DHL. Put a comma between several." },
  shipping_tracking_number: { kind: "text", label: "Tracking number", help: "Put a comma between several." },
  shipping_date: { kind: "text", label: "Date sent", help: "" },
  shipping_documentation: { kind: "file", label: "Proof of delivery", help: "The carrier's page or slip showing it arrived, with the full address." },
  customer_signature: { kind: "file", label: "Customer's signature", help: "On a delivery slip or a contract." },
  access_activity_log: { kind: "long", label: "Downloads and access", help: "Proof the customer got and used what they bought: when, and from which IP address." },
  service_date: { kind: "text", label: "Date of the service", help: "If you sold a service, when you did it." },
  service_documentation: { kind: "file", label: "Proof of the service", help: "A signed contract, work order or booking." },
  customer_communication: { kind: "file", label: "Messages with the customer", help: "Emails or chats, best of all one where they say they got it or are happy with it." },
  receipt: { kind: "file", label: "Receipt or invoice", help: "What you sent the customer when they paid." },
  refund_policy: { kind: "file", label: "Your refund policy", help: "As the customer saw it." },
  refund_policy_disclosure: { kind: "long", label: "How they saw your refund policy", help: "Where it was shown before they paid." },
  refund_refusal_explanation: { kind: "long", label: "Why they are not owed a refund", help: "" },
  cancellation_policy: { kind: "file", label: "Your cancellation policy", help: "As the customer saw it." },
  cancellation_policy_disclosure: { kind: "long", label: "How they saw your cancellation policy", help: "Where it was shown before they paid." },
  cancellation_rebuttal: { kind: "long", label: "Why the subscription was not cancelled", help: "Say if they never asked to cancel, or asked after this payment." },
  duplicate_charge_id: { kind: "text", label: "Stripe ID of the other payment", help: "The payment they think is the same one. It starts with ch_ in Stripe." },
  duplicate_charge_explanation: { kind: "long", label: "Why the two payments are different", help: "What each one was for." },
  duplicate_charge_documentation: { kind: "file", label: "Proof they are different", help: "Such as a receipt for each." },
  uncategorized_text: { kind: "long", label: "Anything else", help: "What happened, in order. Keep to facts the bank can check." },
  uncategorized_file: { kind: "file", label: "Another file", help: "" },
} as const satisfies Record<string, { kind: Kind; label: string; help: string }>;

export type EvidenceField = keyof typeof EVIDENCE;
/** A file's value is Stripe's id for it. */
export type Evidence = Partial<Record<EvidenceField, string>>;

export const EVIDENCE_FIELDS = Object.keys(EVIDENCE) as EvidenceField[];
export const isFile = (f: EvidenceField) => EVIDENCE[f].kind === "file";
export const FILE_FIELDS = EVIDENCE_FIELDS.filter(isFile);

/** Stripe's own limits: a long text, and all of them together. It gives none for the short ones. */
export const evidenceMax = (f: EvidenceField) => (EVIDENCE[f].kind === "long" ? 20_000 : 1_000);
export const ALL_TEXT_MAX = 150_000;

/** The delivery itself. */
const SENT: EvidenceField[] = ["shipping_documentation", "shipping_tracking_number", "shipping_carrier", "shipping_date", "shipping_address", "customer_signature"];
/** Who used it, for something that was never posted. */
const USED: EvidenceField[] = ["access_activity_log", "customer_purchase_ip"];
const WHO: EvidenceField[] = ["customer_name", "customer_email_address", "billing_address"];

type Sold = { shipped: boolean; digital: boolean };

/** What to fill in first, in the order it is asked for. Every other field can still be sent. */
export function recommendedEvidence(reason: string, sold: Sold): EvidenceField[] {
  const got = [...(sold.shipped ? SENT : []), ...(sold.digital || !sold.shipped ? USED : [])];
  const list: EvidenceField[] = (() => {
    switch (reason) {
      case "fraudulent":
      case "unrecognized":
      case "debit_not_authorized":
        return [...WHO, "product_description", ...got, "customer_communication"];
      case "product_not_received":
        return ["product_description", ...got, ...WHO, "customer_communication"];
      case "product_unacceptable":
        return [
          "product_description", "customer_communication", "refund_policy", "refund_policy_disclosure", "refund_refusal_explanation",
          ...(sold.digital ? (["access_activity_log"] as const) : []),
        ];
      case "credit_not_processed":
        return ["refund_refusal_explanation", "refund_policy", "refund_policy_disclosure", "customer_communication"];
      case "subscription_canceled":
        return ["cancellation_rebuttal", "cancellation_policy", "cancellation_policy_disclosure", "customer_communication", "access_activity_log"];
      case "duplicate":
        return [
          "duplicate_charge_explanation", "duplicate_charge_id", "duplicate_charge_documentation", "customer_communication",
          ...(sold.shipped ? (["shipping_documentation"] as const) : []),
        ];
      default:
        return ["product_description", ...WHO, ...got, "receipt", "customer_communication"];
    }
  })();
  return [...list, "uncategorized_text", "uncategorized_file"];
}

/** What the bank is looking for, in a sentence. Never who is likely to win. */
export function whatToShow(reason: string, sold: Sold): string {
  const theyGotIt = sold.shipped ? "that it was delivered to their address" : "that they downloaded or used it";
  switch (reason) {
    case "fraudulent":
    case "unrecognized":
    case "debit_not_authorized":
      return `Show that the real cardholder made this purchase, and ${theyGotIt}.`;
    case "product_not_received":
      return `Show ${theyGotIt}.`;
    case "product_unacceptable":
      return "Show that what they got was as described, or that they did not ask to return it.";
    case "credit_not_processed":
      return "Show that you refunded them, or why your refund policy means they are not owed one.";
    case "subscription_canceled":
      return "Show that it was still running when they were charged, and how they were told to cancel it.";
    case "duplicate":
      return "Show that the two payments were for different things, or that you already refunded one.";
    default:
      return "Ask the customer why they disputed it, then show what they bought and that they got it.";
  }
}

/** What this store recorded about the sale. */
export type SaleRecords = {
  order: { number: number; placedAt: Date; totalMinor: number; currency: string; shippingAddress: CartAddress | null } | null;
  /** As the customer gave it with their card, from Stripe. */
  billing: { name: string | null; email: string | null; address: string | null };
  customer: { name: string | null; email: string | null };
  lines: { title: string; variantTitle: string | null; quantity: number; addOns: { name: string }[] }[];
  /** Cancelled ones left out. */
  shipments: { carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; delivered: boolean; at: Date }[];
  downloads: { fileName: string; at: Date; ip: string | null; userAgent: string | null }[];
  licenceKeys: { count: number; at: Date } | null;
  /** Customer emails that left and did not come back. */
  emails: { what: string; to: string; at: Date }[];
  refunds: { amountMinor: number; at: Date }[];
  /** Paid, not refunded and with no dispute we know of. */
  earlierOrders: { count: number; first: Date } | null;
  membership: { tierName: string; since: Date; renewalStoppedAt: Date | null } | null;
};

const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
const minute = (d: Date) => `${day(d)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
const joined = (values: (string | null)[]) => [...new Set(values.map((v) => v?.trim()).filter(Boolean))].join(", ");

/** Enough of a long history to prove the point, newest kept. A field takes 20,000 characters. */
const LOG_ENTRIES = 60;

export function evidenceFromRecords(r: SaleRecords): Evidence {
  const name = r.customer.name ?? r.billing.name ?? r.order?.shippingAddress?.name ?? null;
  const email = r.customer.email ?? r.billing.email;
  /** Only the country is left on an order whose customer was erased (D100). */
  const shipTo = r.order?.shippingAddress?.line1 ? addressLines({ ...r.order.shippingAddress, phone: null }).join(", ") : null;

  const log = [
    ...r.downloads
      .slice(0, LOG_ENTRIES)
      .map((d) => ({
        at: d.at,
        text: `${minute(d.at)}: downloaded "${d.fileName}"${d.ip ? ` from IP address ${d.ip}` : ""}${d.userAgent ? ` (${d.userAgent.slice(0, 160)})` : ""}`,
      })),
    ...(r.licenceKeys
      ? [{ at: r.licenceKeys.at, text: `${minute(r.licenceKeys.at)}: ${r.licenceKeys.count} licence ${r.licenceKeys.count === 1 ? "key" : "keys"} given to the customer` }]
      : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const values: Record<string, string | null> = {
    product_description: r.lines.length
      ? r.lines
          .map((l) => `${l.quantity} x ${l.title}${l.variantTitle ? ` (${l.variantTitle})` : ""}${l.addOns.map((a) => `, with ${a.name}`).join("")}`)
          .join("\n")
      : r.membership
        ? `Membership: ${r.membership.tierName}. It renews automatically.`
        : null,
    customer_name: name,
    customer_email_address: email,
    billing_address: r.billing.address,
    shipping_address: shipTo,
    shipping_carrier: joined(r.shipments.map((s) => s.carrier)),
    shipping_tracking_number: joined(r.shipments.map((s) => s.trackingNumber)),
    shipping_date: joined(r.shipments.map((s) => day(s.at))),
    access_activity_log: log.map((l) => l.text).join("\n"),
    uncategorized_text: history(r),
  };
  return Object.fromEntries(
    Object.entries(values).flatMap(([f, v]) => (v?.trim() ? [[f, v.trim().slice(0, evidenceMax(f as EvidenceField))]] : [])),
  );
}

/** What happened, in order, from this store's own records. */
function history(r: SaleRecords): string {
  const events: { at: Date; text: string }[] = [
    ...(r.membership ? [{ at: r.membership.since, text: `joined the "${r.membership.tierName}" membership` }] : []),
    ...(r.membership?.renewalStoppedAt ? [{ at: r.membership.renewalStoppedAt, text: "automatic renewal was turned off" }] : []),
    ...(r.order
      ? [{ at: r.order.placedAt, text: `order #${r.order.number} placed and paid by card: ${formatMinor(r.order.totalMinor, r.order.currency)}` }]
      : []),
    ...r.emails.slice(0, LOG_ENTRIES).map((e) => ({ at: e.at, text: `${e.what} emailed to ${e.to}` })),
    ...r.shipments.map((s) => ({
      at: s.at,
      text:
        `sent${s.carrier ? ` with ${s.carrier}` : ""}${s.trackingNumber ? `, tracking number ${s.trackingNumber}` : ""}` +
        `${s.trackingUrl ? ` (${s.trackingUrl})` : ""}${s.delivered ? ". Since marked as delivered" : ""}`,
    })),
    ...r.refunds.map((f) => ({ at: f.at, text: `${formatMinor(f.amountMinor, r.order?.currency ?? "USD")} refunded` })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const before = r.earlierOrders
    ? `The same customer had already bought from this store ${r.earlierOrders.count === 1 ? "once" : `${r.earlierOrders.count} times`}, starting on ${day(r.earlierOrders.first)}.`
    : null;
  if (events.length === 0) return before ?? "";
  return [
    "From the store's records:",
    ...events.map((e) => `${minute(e.at)}: ${e.text}`),
    ...(before ? ["", before] : []),
  ].join("\n");
}
