import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/types";

const api = vi.hoisted(() => ({
  updateCustomer: vi.fn(),
  previewCustomerDeletion: vi.fn(),
  deleteCustomer: vi.fn(),
}));
const { updateCustomer } = api;
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/commerce", () => api);
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { CustomerDetails, DeleteCustomer } from "./customer-details";

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  updateCustomer.mockResolvedValue({});
  api.previewCustomerDeletion.mockResolvedValue({
    ok: true,
    dryRun: true,
    result: { id: 4, deleted: true, renewalsEnded: 3 },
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

  it("checks renewals first and only navigates after a confirmed deletion", async () => {
    api.deleteCustomer.mockResolvedValue({
      ok: true,
      dryRun: false,
      result: { id: 4, deleted: true },
    });
    render(<DeleteCustomer customer={customer} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete customer" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/cancel immediately: 3/)).toBeTruthy();
    expect(api.previewCustomerDeletion).toHaveBeenCalledWith(4);
    expect(api.deleteCustomer).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Delete customer" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/dashboard/customers"));
    expect(api.deleteCustomer).toHaveBeenCalledWith(4);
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
