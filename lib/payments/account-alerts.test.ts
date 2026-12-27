import { describe, expect, it } from "vitest";
import { cardPaymentsOff, cardPaymentsOn, stripeDisconnected } from "../email/templates/stripe-account";
import { cardPaymentsChange } from "./account-alerts";

const NOW = new Date("2026-12-27T10:00:00Z");

describe("when a merchant is told about card payments (D139)", () => {
  it("is when Stripe turns them off, and again when it turns them back on", () => {
    const off = cardPaymentsChange({ chargesEnabled: "true" }, { chargesEnabled: "false" }, NOW);
    expect(off).toEqual({ change: "off", config: { chargesEnabled: "false", chargesOffSince: NOW.toISOString() } });

    const still = cardPaymentsChange(off.config, { ...off.config, requirementsDue: "external_account" }, NOW);
    expect(still.change).toBeNull();
    expect(still.config.chargesOffSince).toBe(NOW.toISOString());

    const on = cardPaymentsChange(still.config, { ...still.config, chargesEnabled: "true" }, NOW);
    expect(on.change).toBe("on");
    expect(on.config).not.toHaveProperty("chargesOffSince");
    expect(cardPaymentsChange(on.config, on.config, NOW).change).toBeNull();
  });

  it("is never for an account verified for the first time, or one not read yet", () => {
    expect(cardPaymentsChange({ chargesEnabled: "false" }, { chargesEnabled: "true" }).change).toBeNull();
    expect(cardPaymentsChange({}, { chargesEnabled: "false" }).change).toBeNull();
    expect(cardPaymentsChange({}, { chargesEnabled: "true" }).change).toBeNull();
  });
});

describe("the emails", () => {
  const shared = { livemode: true, paymentsUrl: "https://markii.shop/dashboard/payments" };

  it("say what Stripe needs and where to give it", () => {
    const own = cardPaymentsOff({ ...shared, managed: false, needs: ["a bank account"] });
    expect(own.text).toContain("Stripe still needs: a bank account. You can give it to them in your Stripe dashboard.");
    expect(own.text).toContain("https://dashboard.stripe.com");
    const managed = cardPaymentsOff({ ...shared, managed: true, needs: [] });
    expect(managed.text).toContain("Settings → Payments in Markii");
    expect(managed.text).toContain(shared.paymentsUrl);
  });

  it("say when it is a test account", () => {
    expect(cardPaymentsOn(shared).text).not.toContain("test account");
    expect(cardPaymentsOn({ ...shared, livemode: false }).text).toContain("test account");
  });

  it("about a disconnect in Stripe, warn about members only when there are some", () => {
    const mail = (renewingMembers: number, takingCards = true) =>
      stripeDisconnected({ ...shared, accountId: "acct_1", takingCards, renewingMembers }).text;
    expect(mail(0)).not.toContain("memberships");
    expect(mail(1)).toContain("One membership still renews");
    expect(mail(3)).toContain("3 memberships still renew");
    expect(mail(3)).toContain("Markii can no longer cancel them");
    expect(mail(3, false)).not.toContain("cannot take cards");
  });
});
