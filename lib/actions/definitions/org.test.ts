import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "../types";

const sync = vi.hoisted(() => vi.fn());
const configured = vi.hoisted(() => vi.fn());
vi.mock("../../billing/stripe-billing", async (original) => ({
  ...(await original<typeof import("../../billing/stripe-billing")>()),
  syncCustomerBillingDetails: sync,
  billingConfigured: configured,
}));

import { updateProfile } from "./org";

const org = {
  id: "org_1",
  name: "Tea",
  billingEmail: "old@tea.example",
  billingAddress: null,
  stripeCustomerId: "cus_1" as string | null,
  planId: "starter",
  createdAt: new Date(0),
};

function context(over: Partial<typeof org> = {}, dryRun = false) {
  const row = { ...org, ...over };
  let set = {};
  const db = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [row] }) }) }),
    update: () => ({
      set: (values: object) => {
        set = values;
        return { where: () => ({ returning: async () => [{ ...row, ...set }] }) };
      },
    }),
  };
  return { actor: { type: "user", id: "u", orgId: "org_1" }, db, dryRun, recordDiff: vi.fn() } as unknown as ActionContext;
}

beforeEach(() => {
  vi.clearAllMocks();
  configured.mockReturnValue(true);
  sync.mockResolvedValue({ ok: true });
});

/** Stripe keeps its own copy of the billing email and would go on writing to the old one. */
describe("changing the billing email", () => {
  const input = { billingEmail: "new@tea.example" };

  it("changes Stripe's copy too", async () => {
    expect(await updateProfile.run(input, context())).toMatchObject(input);
    expect(sync).toHaveBeenCalledWith({ customerId: "cus_1", name: "Tea", email: "new@tea.example", address: null });
  });

  it("is refused, not half done, when Stripe does not answer", async () => {
    sync.mockResolvedValue({ ok: false, code: "unavailable", message: "timeout" });
    await expect(updateProfile.run(input, context())).rejects.toMatchObject({ status: 502 });
  });

  it("goes ahead when the Stripe customer no longer exists", async () => {
    sync.mockResolvedValue({ ok: false, code: "unavailable", message: "No such customer", status: 404 });
    expect(await updateProfile.run(input, context())).toMatchObject(input);
  });

  it("leaves Stripe alone on a dry run, with no customer, and for any other field", async () => {
    await updateProfile.run(input, context({}, true));
    await updateProfile.run(input, context({ stripeCustomerId: null }));
    await updateProfile.run({ name: "Coffee" }, context());
    expect(sync).not.toHaveBeenCalled();
  });
});
