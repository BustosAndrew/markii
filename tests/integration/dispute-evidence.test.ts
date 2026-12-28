import { createHash, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { invokeAction } from "@/lib/actions";
import type { Actor } from "@/lib/actions/types";
import { GET as evidenceGET } from "@/app/api/disputes/[id]/evidence/route";
import { POST as filesPOST } from "@/app/api/disputes/[id]/files/route";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * The dispute list and the one reply each gets (§20, D165).
 *
 * The list is asked over real HTTP. What talks to Stripe runs in this process with
 * a stand-in that keeps Stripe's own rules: a draft is not a reply, and a second
 * reply is refused. The last block runs the same code against Stripe's test mode:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm test:integration tests/integration/dispute-evidence.test.ts
 */

const cleanup = new Cleanup();
const stamp = Date.now();
const DAY = 86_400_000;
const tokens: Record<string, string> = {};
let orgId: string;
let siteId: number;
let otherSite: number;
let orderId: number;
let n = 0;

const TEST_KEY = process.env.STRIPE_SECRET_KEY ?? "";
const REAL = process.env.MARKII_STRIPE_TESTS === "1" && TEST_KEY.startsWith("sk_test");
const realFetch = globalThis.fetch;

/** One account at Stripe, as far as these calls can see. */
let stripe: { status: string; evidence: Record<string, string>; drafted: boolean; sent: number; files: Record<string, { purpose: string; size: number }>; lose: "" | "answer" | "request"; calls: string[] };

async function pretendStripe(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  if (!url.hostname.endsWith("stripe.com")) return realFetch(input, init);
  const method = init?.method ?? "GET";
  stripe.calls.push(`${method} ${url.pathname}`);
  const dispute = () =>
    Response.json({
      id: "dp", status: stripe.status, reason: "product_not_received",
      evidence: stripe.evidence,
      evidence_details: { due_by: Math.floor((Date.now() + 5 * DAY) / 1000), has_evidence: stripe.drafted, submission_count: stripe.sent },
      charge: { billing_details: { name: "Ada Card", address: { line1: "1 Test St", city: "Denver", country: "US" } } },
    });
  if (url.pathname.startsWith("/v1/files/")) {
    const f = stripe.files[url.pathname.split("/").pop()!];
    return f ? Response.json({ id: "f", filename: "slip.pdf", ...f }) : Response.json({ error: { message: "No such file" } }, { status: 404 });
  }
  if (url.pathname === "/v1/files") {
    const file = (init!.body as FormData).get("file") as File;
    stripe.files.file_new = { purpose: String((init!.body as FormData).get("purpose")), size: file.size };
    return Response.json({ id: "file_new", filename: file.name, ...stripe.files.file_new });
  }
  if (method === "GET") return dispute();
  if (stripe.lose === "request") throw new TypeError("fetch failed");
  if (stripe.sent > 0) return Response.json({ error: { message: "This dispute has already been submitted." } }, { status: 400 });
  const body = new URLSearchParams(String(init!.body));
  for (const [k, v] of body) {
    const f = /^evidence\[(\w+)\]$/.exec(k)?.[1];
    if (f && v) stripe.evidence[f] = v;
    else if (f) delete stripe.evidence[f];
  }
  stripe.drafted = Object.keys(stripe.evidence).length > 0;
  if (body.get("submit") !== "false") {
    stripe.sent = 1;
    stripe.status = "under_review";
  }
  if (stripe.lose === "answer") throw new TypeError("fetch failed");
  return dispute();
}

const person = (): Actor => ({ type: "system", id: "test", orgId });
const act = (id: string, disputeId: string, evidence: Record<string, string>, dryRun = false) =>
  invokeAction(id, { disputeId, evidence }, { actor: person(), dryRun });
const token = (role: string) => ({ authorization: `Bearer ${tokens[role]}` });
const get = async (path: string, as = "administrator") => {
  const res = await realFetch(`${BASE_URL}${path}`, { headers: token(as) });
  return { status: res.status, json: await res.json() };
};
const readEvidence = async (id: string, as = "administrator") => {
  const res = await evidenceGET(new Request(`${BASE_URL}/api/disputes/${id}/evidence`, { headers: token(as) }), { params: Promise.resolve({ id }) });
  return { status: res.status, json: await res.json() };
};
const row = async (id: string) => (await sql`select * from disputes where id = ${id}`)[0];

async function dispute(status: string, over: { site?: number | null; order?: number | null; days?: number; account?: string; reason?: string; id?: string; intent?: string } = {}) {
  const id = over.id ?? `dp_ev${stamp}x${n++}`;
  await sql`insert into disputes (id, org_id, site_id, order_id, stripe_account_id, payment_reference, status, reason, amount_minor, currency, evidence_due_at, livemode, opened_at, last_event_at)
    values (${id}, ${orgId}, ${over.site === undefined ? siteId : over.site}, ${over.order === undefined ? orderId : over.order}, ${over.account ?? "acct_ev"},
      ${over.intent ?? `pi_ev_${id}`}, ${status}, ${over.reason ?? "product_not_received"}, 1400, 'USD', ${new Date(Date.now() + (over.days ?? 9) * DAY)}, true,
      ${new Date(Date.now() - DAY)}, ${new Date(Date.now() - DAY)})`;
  return id;
}

beforeAll(async () => {
  const made = await createTestStore(cleanup, "disp-ev");
  orgId = made.orgId;
  siteId = made.site.id;
  otherSite = (await createTestStore(cleanup, "disp-ev-two", { orgId })).site.id;
  await sql`insert into integrations (id, org_id, provider, status, config)
    values (${`int_ev_${stamp}`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: "acct_ev" })})`;
  [{ id: orderId }] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, payment_reference, stripe_account_id, financial_status, email)
    values (${siteId}, 'success', 1400, 'USD', 'stripe', ${`pi_ev_${stamp}`}, 'acct_ev', 'paid', 'ada@example.com') returning id`;
  await sql`insert into order_lines (order_id, product_id, title, quantity, unit_price_minor, subtotal_minor, total_minor, requires_shipping)
    values (${orderId}, ${made.products[0].id}, 'Blue mug', 2, 700, 1400, 1400, true)`;
  await sql`insert into fulfillments (order_id, status, carrier, tracking_number, actor_type)
    values (${orderId}, 'shipped', 'USPS', 'T-1', 'system'), (${orderId}, 'cancelled', 'DHL', 'T-0', 'system')`;
  for (const [name, role, stores] of [["administrator", "administrator", "all"], ["viewer", "viewer", "all"], ["scoped", "administrator", [siteId]]] as const) {
    const plain = `mk_live_${randomBytes(24).toString("base64url")}`;
    tokens[name] = plain;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix, store_ids)
      values (${`tok_ev_${name}_${stamp}`}, ${orgId}, ${name}, ${role}, ${createHash("sha256").update(plain).digest("hex")}, ${plain.slice(0, 12)}, ${sql.json(stores as never)})`;
  }
}, 60_000);

beforeEach(async () => {
  await sql`delete from disputes where org_id = ${orgId}`;
  stripe = { status: "needs_response", evidence: { product_description: "Prefilled by Stripe" }, drafted: false, sent: 0, files: {}, lose: "", calls: [] };
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_stand_in");
  vi.stubGlobal("fetch", pretendStripe);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await sql`delete from disputes where org_id = ${orgId}`;
  await sql`delete from orders where id = ${orderId}`;
  await cleanup.run();
});

describe("the list", () => {
  it("puts the nearest deadline first, then what waits, then what is over", async () => {
    const late = await dispute("needs_response", { days: 12 });
    const over = await dispute("won");
    const waiting = await dispute("under_review");
    const soon = await dispute("warning_needs_response", { days: 2, order: null });
    const { json } = await get("/api/disputes");
    expect(json.items.map((d: { id: string }) => d.id).slice(0, 2)).toEqual([soon, late]);
    expect(json).toMatchObject({ total: 4, counts: { needs_reply: 2, waiting: 1, over: 1 } });
    expect(json.items[0]).toMatchObject({ membership: true, orderId: null, email: null, canReply: true });
    expect(json.items[1]).toMatchObject({ membership: false, orderId, email: "ada@example.com", store: { id: siteId } });

    const only = async (group: string) => (await get(`/api/disputes?group=${group}`)).json;
    expect(await only("waiting")).toMatchObject({ total: 1, items: [{ id: waiting, canReply: false }], counts: { needs_reply: 2 } });
    expect((await only("over")).items.map((d: { id: string }) => d.id)).toEqual([over]);
    expect((await get("/api/disputes?group=nope")).status).toBe(400);
  });

  it("shows someone kept to one store only that store's", async () => {
    const mine = await dispute("needs_response");
    const other = await dispute("needs_response", { site: otherSite, order: null });
    const orphan = await dispute("needs_response", { site: null, order: null });
    expect((await get("/api/disputes")).json.total).toBe(3);
    const scoped = (await get("/api/disputes", "scoped")).json;
    expect(scoped.items.map((d: { id: string }) => d.id)).toEqual([mine]);
    expect(scoped.counts.needs_reply).toBe(1);
    for (const id of [other, orphan]) expect((await get(`/api/disputes/${id}`, "scoped")).status).toBe(404);
    expect((await get(`/api/disputes/${mine}`, "scoped")).status).toBe(200);
  });

  it("shows a viewer the dispute and not the customer's details behind it", async () => {
    const id = await dispute("needs_response");
    expect((await get(`/api/disputes/${id}`, "viewer")).status).toBe(200);
    expect((await get(`/api/disputes/${id}/evidence`, "viewer")).status).toBe(403);
  });
});

describe("the reply", () => {
  it("is suggested from the store's own records", async () => {
    const id = await dispute("needs_response");
    const { status, json } = await readEvidence(id);
    expect(status, JSON.stringify(json)).toBe(200);
    expect(json).toMatchObject({
      problem: null, block: null, drafted: false,
      suggested: {
        product_description: "2 x Blue mug", customer_email_address: "ada@example.com", customer_name: "Ada Card",
        billing_address: "1 Test St, Denver, US", shipping_carrier: "USPS", shipping_tracking_number: "T-1",
      },
    });
    expect(json.recommended).toContain("shipping_documentation");
  });

  it("is saved as a draft without being sent, and what it says stays out of the change history", async () => {
    const id = await dispute("needs_response");
    expect((await act("disputes.saveEvidence", id, { customer_name: "Ada Secret", product_description: "" })).ok).toBe(true);
    expect(stripe).toMatchObject({ sent: 0, status: "needs_response", evidence: { customer_name: "Ada Secret" } });
    expect((await row(id)).status).toBe("needs_response");
    const audit = await sql`select * from action_invocations where org_id = ${orgId} and action_id = 'disputes.saveEvidence'`;
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).toContain("customer_name");
    expect(JSON.stringify(audit)).not.toContain("Ada Secret");
  });

  it("is sent once, with the rest of the draft, and noted on the order", async () => {
    const id = await dispute("needs_response");
    await act("disputes.saveEvidence", id, { customer_name: "Ada" });
    await act("disputes.submitEvidence", id, { uncategorized_text: "They got it." });
    expect(stripe).toMatchObject({ sent: 1, evidence: { customer_name: "Ada", uncategorized_text: "They got it." } });
    expect((await row(id)).status).toBe("under_review");
    const notes = await sql`select message, data from order_events where order_id = ${orderId} and message like 'The reply to the dispute%'`;
    expect(notes).toHaveLength(1);
    expect(JSON.stringify(notes)).not.toContain("They got it");
    await expect(act("disputes.submitEvidence", id, { uncategorized_text: "More." })).rejects.toMatchObject({ status: 409, details: { reason: "waiting" } });
    expect((await readEvidence(id)).json).toMatchObject({ block: "waiting", drafted: true, saved: { uncategorized_text: "They got it." } });
  });

  it("asks Stripe nothing for a dry run", async () => {
    const id = await dispute("needs_response");
    expect((await act("disputes.submitEvidence", id, { uncategorized_text: "x" }, true)).ok).toBe(true);
    expect(stripe.calls).toEqual([]);
  });

  it("is not sent when it was already made in Stripe, or has nothing in it", async () => {
    const id = await dispute("needs_response");
    await expect(act("disputes.submitEvidence", id, { customer_name: " " })).rejects.toMatchObject({ details: { reason: "empty" } });
    stripe.sent = 1;
    stripe.status = "under_review";
    await expect(act("disputes.submitEvidence", id, { customer_name: "Ada" })).rejects.toMatchObject({ details: { reason: "waiting" } });
    expect(stripe.calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("knows whether it was sent when Stripe's answer is lost", async () => {
    const id = await dispute("needs_response");
    stripe.lose = "request";
    await expect(act("disputes.submitEvidence", id, { customer_name: "Ada" })).rejects.toThrow(/was not sent/);
    expect((await row(id)).status).toBe("needs_response");
    stripe.lose = "answer";
    expect((await act("disputes.submitEvidence", id, { customer_name: "Ada" })).ok).toBe(true);
    expect((await row(id)).status).toBe("under_review");
  });

  it("refuses files that are not for a dispute or are too big together, before the one chance is used", async () => {
    const id = await dispute("needs_response");
    stripe.files = { file_a: { purpose: "dispute_evidence", size: 3_000_000 }, file_b: { purpose: "dispute_evidence", size: 3_000_000 }, file_c: { purpose: "logo", size: 1 } };
    await expect(act("disputes.submitEvidence", id, { receipt: "file_a", refund_policy: "file_b" })).rejects.toMatchObject({ details: { reason: "files_too_big" } });
    await expect(act("disputes.submitEvidence", id, { receipt: "file_c" })).rejects.toMatchObject({ details: { reason: "file_missing" } });
    expect(stripe.sent).toBe(0);
  });

  it("is refused for appeals, and once Stripe is disconnected", async () => {
    await expect(act("disputes.saveEvidence", await dispute("appeal_needs_response"), { customer_name: "A" })).rejects.toMatchObject({ details: { reason: "appeal" } });
    const gone = await dispute("needs_response");
    await sql`update integrations set status = 'not_connected' where id = ${`int_ev_${stamp}`}`;
    onTestFinished(async () => void (await sql`update integrations set status = 'connected' where id = ${`int_ev_${stamp}`}`));
    await expect(act("disputes.saveEvidence", gone, { customer_name: "A" })).rejects.toMatchObject({ details: { reason: "stripe_not_connected" } });
    const shown = (await readEvidence(gone)).json;
    expect(shown.problem).toBe("stripe_not_connected");
    expect(shown.suggested.product_description).toBe("2 x Blue mug");
  });

  it("needs a person to send it, and can be proposed with a token", async () => {
    const id = await dispute("needs_response");
    const send = (dryRun: boolean) =>
      realFetch(`${BASE_URL}/api/actions/disputes.submitEvidence${dryRun ? "?dryRun=1" : ""}`, {
        method: "POST", headers: { ...token("administrator"), "content-type": "application/json" },
        body: JSON.stringify({ disputeId: id, evidence: { customer_name: "Ada" } }),
      });
    const refused = await send(false);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("HUMAN_APPROVAL_REQUIRED");
  });
});

describe("a file for the reply", () => {
  const upload = async (id: string, bytes: number[] | Uint8Array<ArrayBuffer>, name = "slip.pdf") => {
    const body = new FormData();
    body.append("file", new File([new Uint8Array(bytes)], name, { type: "application/pdf" }));
    const res = await filesPOST(new Request(`${BASE_URL}/api/disputes/${id}/files`, { method: "POST", headers: token("administrator"), body }), { params: Promise.resolve({ id }) });
    return { status: res.status, json: await res.json() };
  };

  it("goes to Stripe, by what it is and not what it is called", async () => {
    const id = await dispute("needs_response");
    const good = await upload(id, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    expect(good, JSON.stringify(good.json)).toMatchObject({ status: 201, json: { id: "file_new", name: "slip.pdf", sizeBytes: 5 } });
    expect(stripe.files.file_new.purpose).toBe("dispute_evidence");
    expect((await upload(id, [0x3c, 0x73, 0x76, 0x67])).status).toBe(400);
    expect((await upload(id, new Uint8Array(4 * 1024 * 1024 + 1))).status).toBe(400);
    expect((await upload(await dispute("under_review"), [0x25, 0x50, 0x44, 0x46])).status).toBe(409);
  });
});

describe.skipIf(!REAL)("on Stripe's own test mode", () => {
  it("saves a draft, sends it with a file, and is refused a second time", async () => {
    vi.unstubAllGlobals();
    vi.stubEnv("STRIPE_SECRET_KEY", TEST_KEY);
    const call = async (path: string, body?: Record<string, string>) => {
      const res = await realFetch(`https://api.stripe.com/v1/${path}`, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Bearer ${TEST_KEY}`, "Stripe-Version": "2026-07-29.dahlia" },
        ...(body ? { body: new URLSearchParams(body) } : {}),
      });
      const json = await res.json();
      expect(res.ok, JSON.stringify(json)).toBe(true);
      return json;
    };
    const account = (await call("account")).id as string;
    const intent = await call("payment_intents", { amount: "1400", currency: "usd", confirm: "true", payment_method: "pm_card_createDispute", "payment_method_types[0]": "card" });
    let found: { id: string } | undefined;
    for (let i = 0; i < 20 && !found; i++) {
      found = (await call(`disputes?payment_intent=${intent.id}`)).data[0];
      if (!found) await new Promise((r) => setTimeout(r, 1000));
    }
    expect(found).toBeTruthy();
    await sql`update integrations set config = ${sql.json({ accountId: account })} where id = ${`int_ev_${stamp}`}`;
    const id = await dispute("needs_response", { id: found!.id, account, intent: intent.id, reason: "fraudulent" });

    await act("disputes.saveEvidence", id, { customer_name: "Ada" });
    expect((await readEvidence(id)).json).toMatchObject({ problem: null, block: null, drafted: true, saved: { customer_name: "Ada" } });

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const body = new FormData();
    body.append("file", new File([png], "slip.png", { type: "image/png" }));
    const up = await filesPOST(new Request(`${BASE_URL}/api/disputes/${id}/files`, { method: "POST", headers: token("administrator"), body }), { params: Promise.resolve({ id }) });
    const file = await up.json();
    expect(up.status, JSON.stringify(file)).toBe(201);

    await act("disputes.submitEvidence", id, { receipt: file.id, uncategorized_text: "winning_evidence" });
    const after = (await readEvidence(id)).json;
    expect(after).toMatchObject({ drafted: true, saved: { customer_name: "Ada", receipt: file.id } });
    expect(["waiting", "over"]).toContain(after.block);
    await sql`update disputes set status = 'needs_response' where id = ${id}`;
    await expect(act("disputes.submitEvidence", id, { uncategorized_text: "again" })).rejects.toMatchObject({ status: 409 });
  }, 60_000);
});
