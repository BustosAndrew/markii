import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, signUpMerchant, sql } from "./helpers";

/**
 * Team invitations, end to end (§16, D64).
 *
 * Until 2026-12-25 an invitation was a row nothing ever connected to a person:
 * it took a seat, sent no mail, and signing up with the invited address made a
 * separate organization. So the assertion that matters is the last one in each
 * chain — the invited person is **inside** the organization, with the role
 * they were given — not that any step answered 200.
 */
describe("team invitations", () => {
  const owner = new Client();
  const invitee = new Client();
  const stranger = new Client();
  const cleanup = new Cleanup();
  const stamp = Date.now();
  const invitedEmail = `test-invited-${stamp}@markii.shop`;
  let orgId: string;
  let invitationId: string;

  beforeAll(async () => {
    const o = await signUpMerchant(owner, "inviter");
    const s = await signUpMerchant(stranger, "stranger");
    cleanup.merchantEmails.push(o.email, s.email, invitedEmail);
    orgId = (await owner.get("/api/me")).json.org.id;
  }, 180_000);

  afterAll(async () => {
    await cleanup.run();
  });

  it("invites, and says whether the mail really went", async () => {
    const res = await owner.post("/api/org/staff/invite", { email: invitedEmail.toUpperCase(), role: "catalog_manager" });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json).toMatchObject({ email: invitedEmail, status: "invited", role: "catalog_manager" });
    expect(typeof res.json.invitationEmail.sent).toBe("boolean");
    expect(res.json.inviteUrl).toContain(`/invite/${res.json.id}`);
    invitationId = res.json.id;

    const again = await owner.post("/api/org/staff/invite", { email: invitedEmail, role: "viewer" });
    expect(again.status).toBe(409);
  });

  it("cannot be marked active by the team, which would strand it", async () => {
    const res = await owner.patch(`/api/org/staff/${invitationId}`, { status: "active" });
    expect(res.status).toBe(409);
  });

  it("is refused to a signed-in account with another address, link or not", async () => {
    expect((await stranger.get("/api/me")).status).toBe(200);
    const res = await stranger.post(`/api/invitations/${invitationId}/accept`, {});
    expect(res.status).toBe(403);
    const [row] = await sql`select user_id, status from staff where id = ${invitationId}`;
    expect(row).toMatchObject({ user_id: null, status: "invited" });
  });

  it("gives an invited newcomer no organization of their own", async () => {
    await signUpMerchant(invitee, "invited", { email: invitedEmail });
    expect((await invitee.get("/api/me")).status).toBe(401);
    const mine = await invitee.get("/api/invitations");
    expect(mine.status).toBe(200);
    expect(mine.json.hasOrganization).toBe(false);
    expect(mine.json.items.map((i: { id: string }) => i.id)).toEqual([invitationId]);
  }, 60_000);

  it("lets them in with the role they were given, once", async () => {
    const joined = await invitee.post(`/api/invitations/${invitationId}/accept`, {});
    expect(joined.status, JSON.stringify(joined.json)).toBe(200);
    expect(joined.json.orgId).toBe(orgId);

    const me = await invitee.get("/api/me");
    expect(me.status).toBe(200);
    expect(me.json.org.id).toBe(orgId);
    expect(me.json.role).toBe("catalog_manager");
    expect(me.json.organizations).toHaveLength(1);

    expect((await invitee.post(`/api/invitations/${invitationId}/accept`, {})).status).toBe(404);
    // The role is real: a catalog manager may not invite anyone.
    expect((await invitee.post("/api/org/staff/invite", { email: "a@example.com", role: "viewer" })).status).toBe(403);
    // …and joining is not a way to a second free month.
    expect((await invitee.post("/api/org", {})).status).toBe(403);
  });

  it("leaves the whole story in the audit log", async () => {
    const log = await owner.get("/api/org/audit");
    expect(log.status).toBe(200);
    const ids = log.json.items.map((i: { action: string }) => i.action);
    expect(ids).toContain("team.invite");
    expect(ids).toContain("team.acceptInvitation");
  });

  it("ends their access when they are removed, and lets them start their own", async () => {
    // A token they made outlives them unless somebody says otherwise (D132).
    expect((await owner.patch(`/api/org/staff/${invitationId}`, { role: "developer" })).status).toBe(200);
    const minted = await invitee.post("/api/org/tokens", { label: "theirs", role: "viewer" });
    expect(minted.status, JSON.stringify(minted.json)).toBe(201);
    const listed = (await owner.get("/api/org/tokens")).json.items.find((t: { id: string }) => t.id === minted.json.id);
    const [{ user_id: theirId }] = await sql`select user_id from staff where id = ${invitationId}`;
    expect(listed.createdByUserId).toBe(theirId);
    const plan = await owner.post("/api/actions/team.removeMember?dryRun=1", { memberId: invitationId });
    expect(plan.json.result.tokensStillActive.map((t: { id: string }) => t.id)).toEqual([minted.json.id]);

    const removed = await owner.del(`/api/org/staff/${invitationId}?revokeTokens=true`);
    expect(removed.status, JSON.stringify(removed.json)).toBe(200);
    expect(removed.json.tokensRevoked.map((t: { id: string }) => t.id)).toEqual([minted.json.id]);
    expect(removed.json.tokensStillActive).toEqual([]);
    const { BASE_URL } = await import("./setup");
    const used = await fetch(`${BASE_URL}/api/org`, { headers: { authorization: `Bearer ${minted.json.token}` } });
    expect(used.status).toBe(401);
    expect((await invitee.get("/api/me")).status).toBe(401);
    const own = await invitee.post("/api/org", {});
    expect(own.status, JSON.stringify(own.json)).toBe(201);
    const me = await invitee.get("/api/me");
    expect(me.json.role).toBe("owner");
    expect(me.json.org.id).not.toBe(orgId);
  });
});
