import { describe, expect, it } from "vitest";
import { accountForPayment, disconnectedConfig, withAccountState, withActiveAccount } from "./accounts";

const OWN = "acct_own";
const MANAGED = "acct_managed";
const state = (accountId: string, chargesEnabled: boolean) => ({
  accountId,
  country: "US",
  detailsSubmitted: true,
  chargesEnabled,
  payoutsEnabled: chargesEnabled,
  requirementsDue: chargesEnabled ? [] : ["external_account"],
});
const onOwn = {
  status: "connected" as const,
  config: { accountId: OWN, chargesEnabled: "true", managedAccountId: MANAGED },
  message: null,
};

describe("which account a past payment is on", () => {
  it("is the one it was taken on, not the one in use now", () => {
    expect(accountForPayment(onOwn, MANAGED)).toBe(MANAGED);
    const onManaged = { status: "connected" as const, config: { accountId: MANAGED, managedAccountId: MANAGED } };
    expect(accountForPayment(onManaged, OWN)).toBe(OWN);
  });

  it("falls back to the account in use for a payment that recorded none", () => {
    expect(accountForPayment(onOwn, null)).toBe(OWN);
  });

  it("after a disconnect, reaches only the account Markii opened", () => {
    const gone = { status: "not_connected" as const, config: disconnectedConfig(onOwn.config) };
    expect(accountForPayment(gone, MANAGED)).toBe(MANAGED);
    expect(accountForPayment(gone, OWN)).toBeNull();
    expect(accountForPayment(gone, null)).toBeNull();
    expect(accountForPayment(null, null)).toBeNull();
  });
});

describe("news about an account", () => {
  it("about the unused account never changes whether the store can take cards", () => {
    const next = withAccountState(onOwn, state(MANAGED, false));
    expect(next?.config).toMatchObject({
      accountId: OWN,
      chargesEnabled: "true",
      managedChargesEnabled: "false",
      managedRequirementsDue: "external_account",
    });
    expect(next?.message).toBeNull();
  });

  it("about the account in use does", () => {
    const next = withAccountState(onOwn, state(OWN, false));
    expect(next?.config.chargesEnabled).toBe("false");
    expect(next?.message).toMatch(/not enabled charges/);
  });

  it("about a stranger's account is ignored", () => {
    expect(withAccountState(onOwn, state("acct_other", true))).toBeNull();
  });

  it("switching moves new payments and keeps the opened account known", () => {
    const next = withActiveAccount(onOwn.config, state(MANAGED, true));
    expect(next.config).toMatchObject({ accountId: MANAGED, managedAccountId: MANAGED, chargesEnabled: "true" });
  });
});

it("disconnecting forgets the merchant's own account and remembers the one holding a balance", () => {
  expect(disconnectedConfig(onOwn.config)).toEqual({ managedAccountId: MANAGED });
});
