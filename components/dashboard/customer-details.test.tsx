import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/types";

const api = vi.hoisted(() => ({
  updateCustomer: vi.fn(),
  previewCustomerDeletion: vi.fn(),
  deleteCustomer: vi.fn(),
  previewCustomerErasure: vi.fn(),
  eraseCustomerByOrder: vi.fn(),
}));
const { updateCustomer } = api;
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/commerce", () => api);
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/api/server", () => ({
  getMe: async () => ({ role: "viewer", org: { currency: "USD" } }),
  getCustomer: async () => ({ ...customer, addresses: [], ordersCount: 0, spent: [], totalSpentMinor: 0 }),
  getCustomerOrders: async () => ({ items: [] }),
  getCustomerMemberships: async () => ({
    items: [
      { id: 1, tier: { name: "Club" }, status: "expired", source: "purchase", renews: true,
        accessEndsAt: "2026-01-10T00:00:00Z", renewalCanceledAt: null },
      { id: 2, tier: { name: "Studio" }, status: "active", source: "purchase", renews: false,
        accessEndsAt: "2027-01-10T00:00:00Z", renewalCanceledAt: "2026-12-10T00:00:00Z" },
    ],
  }),
}));

import CustomerDetailPage from "@/app/(platform)/(dashboard)/dashboard/customers/[id]/page";
import { CustomerDetails } from "./customer-details";
import { DeleteCustomer } from "./erase-customer";

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  updateCustomer.mockResolvedValue({});
  api.previewCustomerDeletion.mockResolvedValue({
    ok: true,
    dryRun: true,
    result: { id: 4, deleted: true, renewalsEnded: 3, orders: 2, orderDetails: "removed" },
  });
});

const customer = {
  id: 4,
  email: "buyer@markii.shop",
  firstName: "Ana",
  lastName: null,
  phone: null,
  acceptsMarketing: false,
  marketingConsentAt: null,
  tags: ["vip"],
  note: null,
};

describe("customer details", () => {
  it("distinguishes membership access from Stripe’s live renewal status", async () => {
    render(await CustomerDetailPage({ params: Promise.resolve({ id: "4" }) }));
    const club = within(screen.getByText("Club").closest("li")!);
    expect(club.getByText("expired")).toBeTruthy();
    expect(club.getByText(/Check Stripe for current billing status/)).toBeTruthy();
    expect(club.queryByText(/renews/i)).toBeNull();
    const studio = within(screen.getByText("Studio").closest("li")!);
    expect(studio.getByText("active")).toBeTruthy();
    expect(studio.getByText(/Renewal stopped on/)).toBeTruthy();
    expect(studio.queryByText(/Check Stripe/)).toBeNull();
  });

  /** Sending an untouched consent box would log, and could date, a consent nobody gave. */
  it("sends only what changed", async () => {
    render(<CustomerDetails customer={customer} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Silva" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() =>
      expect(updateCustomer).toHaveBeenCalledWith({ customerId: 4, lastName: "Silva" }),
    );
  });

  it("sends nothing when nothing changed, and offers no way to edit the email", () => {
    render(<CustomerDetails customer={customer} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    expect(
      screen.queryByLabelText(/email$/i, { selector: "input[type=text], input[type=email]" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(updateCustomer).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit details" })).toBeTruthy();
  });

  it("keeps details visible when editing is unavailable", () => {
    render(<CustomerDetails customer={customer} canEdit={false} />);
    expect(screen.getByText(customer.email)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  const openDialog = async () => {
    render(<DeleteCustomer customer={customer} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete customer" }));
    return within(await screen.findByRole("dialog"));
  };

  it("says what goes first and only navigates after a confirmed deletion", async () => {
    api.deleteCustomer.mockResolvedValue({ ok: true, dryRun: false, result: { id: 4, deleted: true } });
    const dialog = await openDialog();
    expect(dialog.getByText(/3 membership subscriptions will be cancelled/)).toBeTruthy();
    expect(dialog.getByText(/also come off 2 past orders/)).toBeTruthy();
    expect(api.previewCustomerDeletion).toHaveBeenCalledWith(4, false);
    expect(api.deleteCustomer).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Delete customer" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/dashboard/customers"));
    expect(api.deleteCustomer).toHaveBeenCalledWith(4, false);
  });

  it("keeps the details on past orders when the box is ticked, and says so", async () => {
    api.deleteCustomer.mockResolvedValue({ ok: true, dryRun: false, result: { id: 4, deleted: true } });
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("checkbox"));
    expect(dialog.getByText(/2 past orders keep the customer/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Delete customer" }));
    await waitFor(() => expect(api.deleteCustomer).toHaveBeenCalledWith(4, true));
  });

  /** The rest can go today; the orders say why they cannot, and nothing offers to remove them. */
  it("offers only to keep them while an order still needs them", async () => {
    api.previewCustomerDeletion.mockRejectedValueOnce(
      new ApiClientError(
        409,
        "CONFLICT",
        "The details on this customer's orders are still needed, so nothing was removed. Order #9 still has items to send.",
        { reason: "details_still_needed" },
      ),
    );
    api.deleteCustomer.mockResolvedValue({ ok: true, dryRun: false, result: { id: 4, deleted: true } });
    const dialog = await openDialog();
    expect(api.previewCustomerDeletion).toHaveBeenLastCalledWith(4, true);
    expect(dialog.getByText(/still needed\. Order #9 still has items to send\. To remove those too/)).toBeTruthy();
    expect(dialog.queryByRole("checkbox")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Delete customer" }));
    await waitFor(() => expect(api.deleteCustomer).toHaveBeenCalledWith(4, true));
  });

  it("shows any other refusal and opens nothing", async () => {
    api.previewCustomerDeletion.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "This customer is checking out right now.", { reason: "checking_out" }),
    );
    render(<DeleteCustomer customer={customer} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete customer" }));
    expect(await screen.findByText(/checking out right now/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports partial Stripe cancellation and keeps the customer on screen", async () => {
    api.deleteCustomer.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "Nothing was removed.", {
        reason: "renewal_not_stopped",
        renewalsEnded: 2,
        renewalsLeft: 1,
      }),
    );
    render(<DeleteCustomer customer={customer} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete customer" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Delete customer" }));
    expect(
      await screen.findByText(/Nothing was removed.*Already cancelled: 2.*Still to stop: 1/),
    ).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
