import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AccountStanding } from "@/lib/api/billing";
import type { AccountClosureImpact } from "@/lib/api/org";
import { CloseAccount } from "./close-account";

const { accountClosureImpact, closeAccount, reopenAccount, refresh } = vi.hoisted(() => ({
  accountClosureImpact: vi.fn(), closeAccount: vi.fn(), reopenAccount: vi.fn(), refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/org", () => ({ accountClosureImpact, closeAccount, reopenAccount }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const subscribed: AccountStanding = { state: "subscribed", message: "" };
const closed: AccountStanding = { state: "closed", message: "", since: "2026-12-25T12:00:00.000Z", eraseAt: "2027-01-24T12:00:00.000Z" };
const impact: AccountClosureImpact = {
  stores: 2, products: 1200, customers: 1, orders: 0, renewingMemberships: 3, planEndsAt: "2027-01-10T12:00:00.000Z", managedPayments: true,
};

it("says what closing affects, and closes nothing until it is confirmed", async () => {
  accountClosureImpact.mockResolvedValue(impact);
  render(<CloseAccount orgName="Tea House" standing={subscribed} />);
  fireEvent.click(screen.getByRole("button", { name: "Close account…" }));
  expect(await screen.findByText("It holds 2 stores, 1,200 products, 1 customer.")).toBeTruthy();
  const dialog = screen.getByRole("dialog").textContent;
  expect(dialog).toContain("3 memberships your customers pay for will pause now");
  expect(dialog).toContain("not refunded");
  expect(dialog).toContain("balance is paid out");
  expect(closeAccount).not.toHaveBeenCalled();

  closeAccount.mockResolvedValue({ eraseAt: closed.state === "closed" ? closed.eraseAt : "" });
  fireEvent.click(screen.getByRole("button", { name: "Close account" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(closeAccount).toHaveBeenCalledTimes(1);
});

it("leaves out what the account does not have, and still warns when it could not count", async () => {
  accountClosureImpact.mockResolvedValueOnce({ ...impact, renewingMemberships: 0, planEndsAt: null, managedPayments: false });
  render(<CloseAccount orgName="Tea House" standing={subscribed} />);
  fireEvent.click(screen.getByRole("button", { name: "Close account…" }));
  await screen.findByText(/It holds/);
  expect(screen.queryByText(/pay for|refunded|paid out/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  accountClosureImpact.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Close account…" }));
  expect(await screen.findByText(/couldn’t count/)).toBeTruthy();
});

it("offers a closed account back, with its date, and says the plan is still ending", async () => {
  reopenAccount.mockResolvedValue({ standing: subscribed, planEndsAt: "2027-01-10T12:00:00.000Z" });
  const { rerender } = render(<CloseAccount orgName="Tea House" standing={closed} />);
  expect(screen.getByText(/will be deleted on/).textContent).toContain("2027");
  expect(screen.queryByRole("button", { name: "Close account…" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reopen account" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  rerender(<CloseAccount orgName="Tea House" standing={subscribed} />);
  expect(screen.getByRole("status").textContent).toContain("still set to end on");
});

it("leaves a suspended account to support", () => {
  render(<CloseAccount orgName="Tea House" standing={{ state: "suspended", message: "", since: "2026-12-25T12:00:00.000Z" }} />);
  expect(screen.queryByRole("button")).toBeNull();
});
