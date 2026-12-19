import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RailStatus } from "@/lib/api/payments";
import { ManagedPayments } from "./managed-payments";

afterEach(cleanup);

const managed = { accountId: "acct_m", country: "US", active: false, chargesEnabled: false, payoutsEnabled: false, requirementsDue: [] };
const show = (stripe: Partial<RailStatus>) =>
  render(
    <ManagedPayments
      stripe={{ rail: "stripe", status: "not_connected", canAcceptPayments: false, ...stripe }}
      onChange={vi.fn()}
    />,
  );

describe("Markii Payments", () => {
  it("offers an account to a merchant who has none", () => {
    show({ managed: null });
    expect(screen.getByRole("button", { name: "Set up Markii Payments" })).toBeTruthy();
    // Not "Markii adds nothing": past the threshold it does.
    expect(screen.getByText(/starts only above your\s+plan.s sales threshold/)).toBeTruthy();
  });

  it("does not claim to take payments, or offer a switch, before Stripe verifies", () => {
    show({ status: "connected", managed });
    expect(screen.getByText(/Not ready yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Switch/ })).toBeNull();
  });

  it("keeps the account reachable after a disconnect, when it may still hold money", () => {
    show({ managed: { ...managed, chargesEnabled: true, payoutsEnabled: true } });
    expect(screen.getByRole("button", { name: "Manage account" })).toBeTruthy();
    expect(screen.getByText(/not in use/)).toBeTruthy();
  });
});
