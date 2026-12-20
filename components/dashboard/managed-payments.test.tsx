import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RailStatus } from "@/lib/api/payments";
import { ApiClientError } from "@/lib/api/types";
import { ManagedPayments } from "./managed-payments";

afterEach(cleanup);

const switchAccount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/payments", () => ({ switchToManagedAccount: switchAccount }));

const managed = {
  accountId: "acct_m",
  country: "US",
  active: false,
  chargesEnabled: false,
  payoutsEnabled: false,
  requirementsDue: [],
};
const show = (stripe: Partial<RailStatus>, canEdit = true, canOpenAccount = true) =>
  render(
    <ManagedPayments
      stripe={{ rail: "stripe", status: "not_connected", canAcceptPayments: false, ...stripe }}
      onChange={vi.fn()}
      canEdit={canEdit}
      canOpenAccount={canOpenAccount}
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

  it("keeps disputes and payouts reachable during a hold even when charges are disabled", () => {
    show(
      { managed: { ...managed, requirementsDue: ["external_account", "person_abc.unknown"] } },
      false,
    );
    expect(screen.getByText(/bank account or debit card/)).toBeTruthy();
    expect(screen.getByText(/other details listed/)).toBeTruthy();
    expect(screen.queryByText(/external_account|person_abc/)).toBeNull();
    expect(screen.getByRole("button", { name: "Manage account" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Markii Payments" })).toBeNull();
  });

  it("does not offer switching during a hold, even for a verified account", () => {
    show({ managed: { ...managed, chargesEnabled: true } }, false);
    expect(screen.getByRole("button", { name: "Manage account" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Markii Payments" })).toBeNull();
  });

  it("shows the account without opening Stripe for read-only staff", () => {
    show({ managed }, false, false);
    expect(screen.getByText("Markii Payments")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("uses a refused switch’s fresh verification requirements instead of stale readiness", async () => {
    switchAccount.mockRejectedValueOnce(
      new ApiClientError(409, "CONFLICT", "Not verified.", {
        requirementsDue: ["representative.dob.day", "representative.dob.month"],
      }),
    );
    show({ managed: { ...managed, chargesEnabled: true } });
    fireEvent.click(screen.getByRole("button", { name: "Use Markii Payments" }));
    expect(await screen.findByText(/date of birth/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Markii Payments" })).toBeNull();
    expect(screen.getByRole("button", { name: "Finish verification" })).toBeTruthy();
  });
});
