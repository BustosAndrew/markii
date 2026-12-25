import { beforeEach, describe, expect, it, vi } from "vitest";

const org = vi.hoisted(() => ({ row: {} as Record<string, unknown> }));
vi.mock("../db", async (original) => ({
  ...(await original<typeof import("../db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [org.row] }) }) }) },
}));

import "../actions/index";
import { getAction } from "../actions/registry";
import { assertAccountStanding } from "./standing-guard";

/** Asks the guard what `invokeAction` asks it, with the flags the action really declares. */
async function outcome(id: string) {
  const def = getAction(id);
  if (!def) throw new Error(`${id} is not registered`);
  return assertAccountStanding("org_1", id, def).then(
    () => "allowed",
    (e: { code: string }) => e.code,
  );
}

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe("a leaked storefront key while the account is on hold", () => {
  beforeEach(() => {
    org.row = {
      stripeSubscriptionId: null,
      subscriptionStatus: null,
      freeTrialEndsAt: ago(-20),
      pastDueSince: null,
      suspendedAt: null,
      suspendedReason: null,
      closedAt: null,
    };
  });

  it("can be revoked after the free month ends, and no new one made", async () => {
    org.row.freeTrialEndsAt = ago(1);
    expect(await outcome("storefront.revokeKey")).toBe("allowed");
    expect(await outcome("storefront.createKey")).toBe("TRIAL_ENDED");
    expect(await outcome("sites.update")).toBe("TRIAL_ENDED");
    // A copy of their own data is not something an unpaid bill withholds (D70).
    expect(await outcome("store.export")).toBe("allowed");
  });

  it("can be revoked while a failing renewal holds writes, and no new one made", async () => {
    Object.assign(org.row, { stripeSubscriptionId: "sub_1", subscriptionStatus: "past_due", pastDueSince: ago(20) });
    expect(await outcome("storefront.revokeKey")).toBe("allowed");
    expect(await outcome("storefront.createKey")).toBe("PAYMENT_PAST_DUE");
  });

  it("can be revoked while Markii has the account suspended, and nothing else opens with it", async () => {
    org.row.suspendedAt = ago(1);
    expect(await outcome("storefront.revokeKey")).toBe("allowed");
    expect(await outcome("storefront.createKey")).toBe("ACCOUNT_SUSPENDED");
    expect(await outcome("store.export")).toBe("ACCOUNT_SUSPENDED");
    expect(await outcome("payments.openManagedSession")).toBe("ACCOUNT_SUSPENDED");
  });

  it("can be revoked on a closed account, which can also be reopened and exported, and not changed", async () => {
    org.row.closedAt = ago(1);
    for (const id of ["storefront.revokeKey", "org.reopen", "store.export", "payments.openManagedSession"]) {
      expect(await outcome(id), id).toBe("allowed");
    }
    expect(await outcome("storefront.createKey")).toBe("ACCOUNT_CLOSED");
    expect(await outcome("sites.update")).toBe("ACCOUNT_CLOSED");
    // Markii's own hold comes first: closing is no way out from under it, and nor is reopening.
    org.row.suspendedAt = ago(1);
    expect(await outcome("org.reopen")).toBe("ACCOUNT_SUSPENDED");
  });
});
