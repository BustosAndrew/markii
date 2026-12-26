import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, signUpMerchant, sql } from "./helpers";

/** Handing an account to someone else (D107). Nothing could, though two messages told merchants to. */
describe("making someone else the owner", () => {
  const seller = new Client();
  const buyer = new Client();
  const cleanup = new Cleanup();
  const buyerEmail = `test-invited-${Date.now()}@markii.shop`;
  let orgId: string;
  let sellerRow: string;
  let buyerRow: string;

  const transfer = (by: Client, memberId: string) => by.post("/api/actions/org.transferOwnership", { memberId });
  const team = async () =>
    Object.fromEntries((await sql`select id, role from staff where org_id = ${orgId}`).map((r) => [r.id, r.role]));

  beforeAll(async () => {
    const s = await signUpMerchant(seller, "seller");
    cleanup.merchantEmails.push(s.email, buyerEmail);
    orgId = (await seller.get("/api/me")).json.org.id;
    [{ id: sellerRow }] = await sql`select id from staff where org_id = ${orgId}`;
    const invited = await seller.post("/api/org/staff/invite", { email: buyerEmail, role: "administrator" });
    expect(invited.status, JSON.stringify(invited.json)).toBe(201);
    buyerRow = invited.json.id;
  }, 180_000);
  afterAll(() => cleanup.run());

  it("waits until they have joined", async () => {
    const r = await transfer(seller, buyerRow);
    expect(r.status).toBe(409);
    expect(r.json.error.message).toMatch(/not accepted their invitation/);
  });

  it("is refused to anyone but the owner, an administrator included", async () => {
    await signUpMerchant(buyer, "invited", { email: buyerEmail });
    expect((await buyer.post(`/api/invitations/${buyerRow}/accept`, {})).status).toBe(200);
    expect((await buyer.get("/api/me")).json.role).toBe("administrator");
    const r = await transfer(buyer, buyerRow);
    expect(r.status).toBe(403);
    expect(r.json.error.message).toMatch(/Only the account's owner/);
    expect((await transfer(seller, sellerRow)).status, "already the owner").toBe(409);
    expect((await transfer(seller, "stf_nobody")).status).toBe(404);
    expect(await team()).toEqual({ [sellerRow]: "owner", [buyerRow]: "administrator" });
  }, 60_000);

  it("changes who is in charge, at once and for both of them", async () => {
    await sql`update staff set store_ids = '[]'::jsonb where id = ${buyerRow}`;
    const r = await transfer(seller, buyerRow);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.result).toMatchObject({ owner: { id: buyerRow, role: "owner", storeIds: "all" }, previousOwner: { id: sellerRow, role: "administrator" } });

    const [me, theirs] = [(await seller.get("/api/me")).json, (await buyer.get("/api/me")).json];
    expect(me.role).toBe("administrator");
    expect(theirs).toMatchObject({ role: "owner", storeIds: "all" });
    expect(theirs.org.ownerId).toBe(theirs.user.id);

    // What only an owner may do has moved with it, and so has not being removable.
    expect((await seller.post("/api/actions/org.close", {})).status).toBe(403);
    expect((await transfer(seller, sellerRow)).status).toBe(403);
    expect((await seller.del(`/api/org/staff/${buyerRow}`)).status).toBe(403);
  });

  it("can be handed back, and is all in the audit log", async () => {
    const both = await Promise.all([transfer(buyer, sellerRow), transfer(buyer, sellerRow)]);
    expect(both.map((r) => r.status).filter((s) => s === 200), JSON.stringify(both)).toHaveLength(1);
    expect(await team()).toEqual({ [sellerRow]: "owner", [buyerRow]: "administrator" });
    const log = await seller.get("/api/org/audit?action=org.transferOwnership");
    expect(log.json.items.length).toBeGreaterThanOrEqual(2);
  });
});
