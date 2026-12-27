import { describe, expect, it } from "vitest";
import "./index";
import { teamInvite } from "../email/templates/team-invite";
import { getAction } from "./registry";

/**
 * Granting access needs a person with a fresh second factor; taking it away
 * must never wait for one, or for an unpaid bill (D64).
 */
describe("who may act in an organization", () => {
  it.each(["team.invite", "team.updateMember", "tokens.create", "org.transferOwnership"])("%s is held for a person who just proved it is them", (id) => {
    expect(getAction(id)).toMatchObject({ riskTier: "high", requiresStepUp: true });
  });

  it.each(["team.removeMember", "tokens.revoke"])("%s waits for nothing", (id) => {
    const def = getAction(id)!;
    expect(def.openOnAnyHold).toBe(true);
    expect(def.requiresStepUp ?? false).toBe(false);
    expect(def.riskTier).not.toBe("high");
  });

  it("leaves a member's API tokens alone unless asked to revoke them", () => {
    const parsed = getAction("team.removeMember")!.input.parse({ memberId: "stf_1" });
    expect(parsed).toEqual({ memberId: "stf_1", revokeTokens: false });
  });

  it("never offers the owner role", () => {
    expect(getAction("team.invite")!.input.safeParse({ email: "a@example.com", role: "owner" }).success).toBe(false);
    expect(getAction("team.updateMember")!.input.safeParse({ memberId: "x", role: "owner" }).success).toBe(false);
    expect(getAction("tokens.create")!.input.safeParse({ label: "x", role: "owner" }).success).toBe(false);
  });

  it("keeps a token's secret out of the audit row", () => {
    const kept = getAction("tokens.create")!.redactResult!({ id: "tok_1", token: "mk_live_secret" });
    expect(JSON.stringify(kept)).not.toContain("mk_live_secret");
  });
});

describe("the invitation email", () => {
  const mail = teamInvite({
    orgName: 'Tea <b>"House"</b>\r\nBcc: x@example.com ' + "z".repeat(200),
    role: "Viewer",
    email: "sam@example.com",
    url: "https://markii.shop/invite/stf_1",
  });

  it("keeps a merchant-chosen name to one short line, and escapes it", () => {
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject.length).toBeLessThan(110);
    expect(mail.html).not.toContain("<b>");
  });

  it("carries the link and the address in both parts", () => {
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain("https://markii.shop/invite/stf_1");
      expect(part).toContain("sam@example.com");
    }
  });
});
