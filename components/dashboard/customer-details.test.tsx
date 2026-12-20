import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateCustomer = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/commerce", () => ({ updateCustomer }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { CustomerDetails } from "./customer-details";

afterEach(cleanup);
beforeEach(() => updateCustomer.mockReset().mockResolvedValue({}));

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
    render(<CustomerDetails customer={customer} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Silva" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledWith({ customerId: 4, lastName: "Silva" }));
  });

  it("sends nothing when nothing changed, and offers no way to edit the email", () => {
    render(<CustomerDetails customer={customer} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    expect(screen.queryByLabelText(/email$/i, { selector: "input[type=text], input[type=email]" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(updateCustomer).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit details" })).toBeTruthy();
  });
});
