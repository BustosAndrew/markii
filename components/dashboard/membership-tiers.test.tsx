import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/types";
import { MembershipTiers } from "./membership-tiers";

const actions = vi.hoisted(() => ({ dryRunAction: vi.fn(), invokeAction: vi.fn() }));
const listCustomers = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/actions", () => actions);
vi.mock("@/lib/api/commerce", () => ({ listCustomers }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const tier = {
  id: 7,
  siteId: 12,
  name: "Gold",
  handle: "gold",
  description: null,
  graceDays: 3,
  activeMemberCount: 1,
  totalMemberCount: 3,
  gatedProductCount: 0,
  grantingProductCount: 0,
  createdAt: "2026-12-19",
  updatedAt: "2026-12-19",
};

function show(canEdit = true) {
  render(
    <MembershipTiers
      canEdit={canEdit}
      sites={[{ id: 12, name: "Main" }]}
      selectedSiteId={12}
      tiers={[tier]}
    />,
  );
}

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
});

it("uses the server preview for subscriptions, membership history and product gates", async () => {
  actions.dryRunAction.mockResolvedValue({
    ok: true,
    dryRun: true,
    result: { id: 7, deleted: true, membershipsRemoved: 3, renewalsEnded: 2, productsUngated: 4 },
  });
  show();
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(actions.dryRunAction).toHaveBeenCalledWith("memberships.deleteTier", { tierId: 7 });
  expect(dialog.getByText(/Delete Gold from Main/)).toBeTruthy();
  expect(dialog.getByText(/remove: 3.*cancel immediately: 2.*4 products/)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(actions.invokeAction).not.toHaveBeenCalled();
});

it("keeps a content-gated tier out of the confirmation flow", async () => {
  actions.dryRunAction.mockRejectedValue(
    new ApiClientError(409, "CONFLICT", "Blocked", {
      reason: "tier_gates_content",
      posts: 1,
      pages: 2,
    }),
  );
  show();
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByText(/Gold still gates 1 post and 2 pages/)).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(actions.invokeAction).not.toHaveBeenCalled();
});

it("scopes the search to the tier's store and distinguishes a previously revoked membership", async () => {
  listCustomers.mockResolvedValue({
    items: [{ siteId: 12, id: 21, email: "buyer@example.com", ordersCount: 0 }],
  });
  actions.invokeAction.mockResolvedValue({
    result: { alreadyRevoked: true, renewalCanceledAt: "2026-12-19" },
  });
  show();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
  expect(listCustomers).toHaveBeenCalledWith(expect.objectContaining({ siteId: 12 }));
  expect(actions.invokeAction).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke" }));
  expect(await screen.findByText(/already revoked.*will not renew/)).toBeTruthy();
  expect(actions.invokeAction).toHaveBeenCalledWith(
    "memberships.revoke",
    { tierId: 7, customerId: 21 },
    undefined,
  );
});

it("never treats invalid days as a grant with no expiry", async () => {
  listCustomers.mockResolvedValue({
    items: [{ siteId: 12, id: 21, email: "buyer@example.com", ordersCount: 0 }],
  });
  actions.invokeAction.mockResolvedValue({ ok: true });
  show();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const days = await screen.findByLabelText(/Days/);
  const grant = screen.getByRole("button", { name: "Grant" });
  for (const value of ["30 days", "0", "1.5", "3651"]) {
    fireEvent.change(days, { target: { value } });
    expect(grant.hasAttribute("disabled")).toBe(true);
  }
  expect(actions.invokeAction).not.toHaveBeenCalled();
  fireEvent.change(days, { target: { value: "" } });
  fireEvent.click(grant);
  expect(await screen.findByText(/Granted to buyer/)).toBeTruthy();
  expect(actions.invokeAction).toHaveBeenCalledWith(
    "memberships.grant",
    { customerId: 21, tierId: 7, durationDays: null },
    undefined,
  );
});

it("keeps membership counts visible to read-only staff without write controls", () => {
  show(false);
  expect(screen.getByText("Gold")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("saves the grace period the merchant chose, and refuses one it cannot", async () => {
  actions.invokeAction.mockResolvedValue({});
  show();
  expect(screen.getByText(/3 days’ grace/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit Gold" }));
  const field = screen.getByLabelText("Grace period (days)") as HTMLInputElement;
  const save = screen.getByRole("button", { name: "Save tier" }) as HTMLButtonElement;
  expect(field.value).toBe("3");
  for (const bad of ["31", "", "1.5"]) {
    fireEvent.change(field, { target: { value: bad } });
    expect(save.disabled).toBe(true);
  }
  fireEvent.change(field, { target: { value: "0" } });
  fireEvent.click(save);
  await vi.waitFor(() =>
    expect(actions.invokeAction.mock.calls[0].slice(0, 2)).toEqual([
      "memberships.updateTier",
      { tierId: 7, name: "Gold", description: null, graceDays: 0 },
    ]),
  );
});
