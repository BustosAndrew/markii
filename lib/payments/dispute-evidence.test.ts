import { beforeEach, describe, expect, it, vi } from "vitest";
import { EVIDENCE_FIELDS, evidenceFromRecords, evidenceMax, FILE_FIELDS, recommendedEvidence, type SaleRecords } from "./dispute-evidence";

vi.mock("server-only", () => ({}));
const http = vi.hoisted(() => ({ stripeFetch: vi.fn() }));
vi.mock("../http/outbound", async (real) => ({ ...(await real<object>()), stripeFetch: http.stripeFetch }));
import { NoAnswerError } from "../http/outbound";
import { readEvidenceFile, readLiveDispute, writeEvidence } from "./stripe-disputes";

const at = (s: string) => new Date(s);
const nothing: SaleRecords = {
  order: null, billing: { name: null, email: null, address: null }, customer: { name: null, email: null }, lines: [], shipments: [],
  downloads: [], licenceKeys: null, emails: [], refunds: [], earlierOrders: null, membership: null,
};

describe("evidence from a store's own records", () => {
  it("says only what was recorded", () => {
    expect(evidenceFromRecords(nothing)).toEqual({});
  });

  it("puts each record where the bank looks for it, and what happened in order", () => {
    const e = evidenceFromRecords({
      ...nothing,
      order: {
        number: 42, placedAt: at("2026-12-01T10:00:00Z"), totalMinor: 1500, currency: "JPY",
        shippingAddress: { name: "Ada Lovelace", line1: "1 Test St", line2: null, city: "Denver", province: "CO", postalCode: "80202", country: "US", phone: "+1 303 555 0100" },
      },
      billing: { name: "A Lovelace", email: "card@example.com", address: "1 Test St, Denver, CO 80202, US" },
      customer: { name: null, email: "ada@example.com" },
      lines: [{ title: "Mug", variantTitle: "Blue", quantity: 2, addOns: [{ name: "Gift box" }] }, { title: "Guide", variantTitle: null, quantity: 1, addOns: [] }],
      shipments: [
        { carrier: "USPS", trackingNumber: "T1", trackingUrl: null, delivered: true, at: at("2026-12-03T09:05:00Z") },
        { carrier: "USPS", trackingNumber: "T2", trackingUrl: null, delivered: false, at: at("2026-12-02T09:05:00Z") },
      ],
      downloads: [{ fileName: "guide.pdf", at: at("2026-12-01T10:07:00Z"), ip: "203.0.113.9", userAgent: "Browser" }],
      emails: [{ what: "receipt", to: "ada@example.com", at: at("2026-12-01T10:01:00Z") }],
      earlierOrders: { count: 2, first: at("2025-06-01T00:00:00Z") },
    });
    expect(e.product_description).toBe("2 x Mug (Blue), with Gift box\n1 x Guide");
    expect(e.customer_name).toBe("A Lovelace");
    expect(e.customer_email_address).toBe("ada@example.com");
    expect(e.shipping_address).toContain("Denver");
    expect(e.shipping_address).not.toContain("555");
    expect(e.shipping_carrier).toBe("USPS");
    expect(e.shipping_tracking_number).toBe("T1, T2");
    expect(e.access_activity_log).toBe('2026-12-01 10:07 UTC: downloaded "guide.pdf" from IP address 203.0.113.9 (Browser)');
    // A download's address is not the one they paid from.
    expect(e.customer_purchase_ip).toBeUndefined();
    const lines = e.uncategorized_text!.split("\n");
    expect(lines[1]).toBe("2026-12-01 10:00 UTC: order #42 placed and paid by card: ¥1,500");
    expect(lines[2]).toContain("receipt emailed to ada@example.com");
    expect(lines[3]).toContain("T2");
    expect(lines.at(-1)).toBe("The same customer had already bought from this store 2 times, starting on 2025-06-01.");
  });

  it("offers no address once the customer was erased, and never more than a field takes", () => {
    const e = evidenceFromRecords({
      ...nothing,
      order: { number: 1, placedAt: at("2026-12-01T10:00:00Z"), totalMinor: 1, currency: "USD", shippingAddress: { name: null, line1: null, line2: null, city: null, province: "CO", postalCode: null, country: "US", phone: null } as never },
      lines: Array.from({ length: 400 }, () => ({ title: "x".repeat(200), variantTitle: null, quantity: 1, addOns: [] })),
    });
    expect(e.shipping_address).toBeUndefined();
    expect(e.product_description!.length).toBe(evidenceMax("product_description"));
  });

  it("recommends real fields once each, and delivery only for what was posted", () => {
    for (const reason of ["fraudulent", "product_not_received", "product_unacceptable", "credit_not_processed", "subscription_canceled", "duplicate", "general"]) {
      for (const sold of [{ shipped: true, digital: false }, { shipped: false, digital: true }, { shipped: true, digital: true }]) {
        const list = recommendedEvidence(reason, sold);
        expect(new Set(list).size, reason).toBe(list.length);
        expect(list.every((f) => EVIDENCE_FIELDS.includes(f))).toBe(true);
        if (!sold.shipped) expect(list.some((f) => f.startsWith("shipping_"))).toBe(false);
      }
    }
  });
});

describe("what is asked of Stripe", () => {
  beforeEach(() => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    http.stripeFetch.mockReset();
  });
  const answers = (json: unknown, status = 200) => http.stripeFetch.mockResolvedValue(Response.json(json, { status }));

  /** Left out, Stripe sends the draft to the bank, for good. */
  it.each([true, false])("always says whether to send it: %s", async (submit) => {
    answers({ id: "dp_1", status: "under_review" });
    expect(await writeEvidence({ account: "acct_1", disputeId: "dp_1", evidence: { customer_name: "Ada", receipt: "" }, submit })).toEqual({ ok: true, status: "under_review" });
    const [url, init] = http.stripeFetch.mock.calls[0];
    expect(url).toBe("https://api.stripe.com/v1/disputes/dp_1");
    expect(init.headers["Stripe-Account"]).toBe("acct_1");
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ submit: String(submit), "evidence[customer_name]": "Ada", "evidence[receipt]": "" });
  });

  it("tells no answer from a refusal", async () => {
    const input = { account: "acct_1", disputeId: "dp_1", evidence: {}, submit: true };
    answers({ error: { message: "Already sent." } }, 400);
    expect(await writeEvidence(input)).toMatchObject({ ok: false, reason: "Already sent.", unknown: false });
    answers({}, 500);
    expect(await writeEvidence(input)).toMatchObject({ ok: false, unknown: true });
    http.stripeFetch.mockRejectedValue(new NoAnswerError("Stripe", null));
    expect(await writeEvidence(input)).toMatchObject({ ok: false, unknown: true });
  });

  it("reads a draft, its files and the card's address", async () => {
    answers({
      id: "dp_1", status: "needs_response", reason: "fraudulent",
      evidence: { customer_name: "Ada", receipt: { id: "file_1", filename: "r.pdf", size: 12 }, shipping_date: null, new_field: "x" },
      evidence_details: { due_by: 1_800_000_000, has_evidence: true, past_due: false, submission_count: 0 },
      charge: { billing_details: { name: "Ada", email: null, address: { line1: "1 Test St", city: "Denver", state: "CO", postal_code: "80202", country: "US" } } },
    });
    const r = await readLiveDispute("acct_1", "dp_1");
    expect(r).toMatchObject({
      ok: true,
      dispute: {
        drafted: true, replied: false, evidence: { customer_name: "Ada", receipt: "file_1" },
        files: { receipt: { id: "file_1", name: "r.pdf", sizeBytes: 12 } }, billing: { address: "1 Test St, Denver, CO 80202, US" },
      },
    });
    const asked = new URL(http.stripeFetch.mock.calls[0][0]).searchParams.getAll("expand[]");
    expect(asked).toEqual([...FILE_FIELDS.map((f) => `evidence.${f}`), "charge"]);
  });

  it("takes only a file that was uploaded for a dispute", async () => {
    answers({ id: "file_1", purpose: "identity_document", size: 5 });
    expect(await readEvidenceFile("acct_1", "file_1")).toEqual({ ok: true, file: null });
    answers({ error: { code: "resource_missing" } }, 404);
    expect(await readEvidenceFile("acct_1", "file_2")).toEqual({ ok: true, file: null });
  });
});
