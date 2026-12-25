import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BillingEmailForm } from "./billing-email-form";

const updateOrg = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/org", async (original) => ({ ...(await original<typeof import("@/lib/api/org")>()), updateOrg }));

afterEach(() => {
  cleanup();
  updateOrg.mockReset();
});

const field = () => screen.getByLabelText("Email") as HTMLInputElement;
const save = () => screen.getByRole("button", { name: "Update billing email" }) as HTMLButtonElement;

it("saves a new address and says where emails go now", async () => {
  updateOrg.mockResolvedValue({ billingEmail: "orders@tea.example" });
  render(<BillingEmailForm currentEmail="owner@tea.example" suspended={false} />);
  expect(field().value).toBe("owner@tea.example");
  expect(save().disabled).toBe(true);
  fireEvent.change(field(), { target: { value: "orders@tea.example" } });
  fireEvent.click(save());
  await waitFor(() => expect(updateOrg).toHaveBeenCalledWith({ billingEmail: "orders@tea.example" }));
  expect((await screen.findByRole("status")).textContent).toContain("orders@tea.example");
  expect(save().disabled).toBe(true);
});

it("claims nothing was saved when it was not", async () => {
  updateOrg.mockRejectedValue(new Error("The billing email was not changed."));
  render(<BillingEmailForm currentEmail="owner@tea.example" suspended={false} />);
  fireEvent.change(field(), { target: { value: "orders@tea.example" } });
  fireEvent.click(save());
  expect(await screen.findByText("The billing email was not changed.")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(save().disabled).toBe(false);
});

it("is shown but not editable during a suspension, which the server refuses", () => {
  render(<BillingEmailForm currentEmail="owner@tea.example" suspended />);
  expect(field().disabled).toBe(true);
  expect(save().disabled).toBe(true);
});
