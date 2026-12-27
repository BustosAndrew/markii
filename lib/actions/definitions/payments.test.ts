import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "../types";

const upsert = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());
const fetchAccount = vi.hoisted(() => vi.fn());
vi.mock("../../integrations", async (original) => ({
  ...(await original<typeof import("../../integrations")>()),
  getIntegration: read,
  upsertIntegration: upsert,
}));
vi.mock("../../payments/connect", async (original) => ({
  ...(await original<typeof import("../../payments/connect")>()),
  fetchAccount,
}));

import { connectRail, disconnectRail, openManagedSession, useManagedAccount as switchAction } from "./payments";

/** Chainable stand-in for the transaction; identity is what the tests check. */
const tx = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : () => tx) }) as never;
const ctx = { actor: { type: "user", id: "u", orgId: "org_1" }, db: tx, dryRun: true, recordDiff: vi.fn() } as unknown as ActionContext;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("DEMO_SKIP_PAYMENT_VERIFICATION", "1");
  upsert.mockImplementation(async (_o, provider, status, config) => ({ provider, status, config, message: null }));
});

afterEach(() => vi.unstubAllEnvs());

describe("payment rail writes", () => {
  it("refuse a wallet while x402 is on hold, and still let one be removed", async () => {
    vi.stubEnv("DEMO_SKIP_PAYMENT_VERIFICATION", "");
    read.mockResolvedValue(null);
    await expect(connectRail.run({ rail: "x402", config: { walletAddress: `0x${"a".repeat(40)}` } }, ctx)).rejects.toThrow(/not available yet/);
    expect(upsert).not.toHaveBeenCalled();
    await disconnectRail.run({ rail: "x402", renewals: "keep" }, ctx);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  /**
   * A dry run skips step-up and human approval because it is rolled back. A
   * write on any other connection is not rolled back — that let a dry run
   * change the payout wallet.
   */
  it("happen on the action's own transaction", async () => {
    read.mockResolvedValue(null);
    await connectRail.run({ rail: "x402", config: { walletAddress: `0x${"a".repeat(40)}` } }, ctx);
    await disconnectRail.run({ rail: "x402", renewals: "keep" }, ctx);
    expect(upsert).toHaveBeenCalledTimes(2);
    for (const call of upsert.mock.calls) expect(call[5]).toBe(tx);
  });
});

describe("switching to the account Markii opened", () => {
  const own = { status: "connected", config: { accountId: "acct_own", managedAccountId: "acct_m" }, message: null };
  const account = { accountId: "acct_m", country: "US", detailsSubmitted: true, payoutsEnabled: false, requirementsDue: [] };

  it("is refused while Stripe has not enabled charges, so a working checkout is not swapped for a dead one", async () => {
    read.mockResolvedValue(own);
    fetchAccount.mockResolvedValue({ ...account, chargesEnabled: false });
    await expect(switchAction.run({}, ctx)).rejects.toMatchObject({ status: 409 });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("moves new payments once it can take them", async () => {
    read.mockResolvedValue(own);
    fetchAccount.mockResolvedValue({ ...account, chargesEnabled: true });
    expect(await switchAction.run({}, ctx)).toMatchObject({ mode: "managed", accountId: "acct_m" });
  });
});

it("the session secret never reaches the audit log", () => {
  expect(JSON.stringify(openManagedSession.redactResult?.({ clientSecret: "secret_x", publishableKey: "pk" }))).not.toContain("secret_x");
});
