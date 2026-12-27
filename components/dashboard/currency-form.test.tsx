import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CurrencyForm } from "./currency-form";

const updateOrg = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/org", async (original) => ({ ...(await original<typeof import("@/lib/api/org")>()), updateOrg }));

afterEach(() => {
  cleanup();
  updateOrg.mockReset();
});

const field = () => screen.getByLabelText("Currency for new products") as HTMLSelectElement;
const save = () => screen.getByRole("button", { name: "Update currency" }) as HTMLButtonElement;

it("saves another currency, after saying what selling in two means", async () => {
  updateOrg.mockResolvedValue({ currency: "EUR" });
  render(<CurrencyForm currentCurrency="USD" held={false} />);
  expect(field().value).toBe("USD");
  expect(save().disabled).toBe(true);
  expect(screen.queryByText(/separate order/)).toBeNull();
  fireEvent.change(field(), { target: { value: "EUR" } });
  expect(screen.getByText(/both USD and EUR/)).toBeTruthy();
  fireEvent.click(save());
  await waitFor(() => expect(updateOrg).toHaveBeenCalledWith({ currency: "EUR" }));
  expect((await screen.findByRole("status")).textContent).toContain("EUR");
  expect(save().disabled).toBe(true);
});

it("claims nothing was saved when it was not", async () => {
  updateOrg.mockRejectedValue(new Error("The currency was not changed."));
  render(<CurrencyForm currentCurrency="USD" held={false} />);
  fireEvent.change(field(), { target: { value: "JPY" } });
  fireEvent.click(save());
  expect(await screen.findByText("The currency was not changed.")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(save().disabled).toBe(false);
});

it("shows a currency it does not offer as the one in use, never another", () => {
  render(<CurrencyForm currentCurrency="AED" held={false} />);
  expect(field().value).toBe("AED");
  expect(save().disabled).toBe(true);
});

it("is shown but not editable while the server refuses it", () => {
  render(<CurrencyForm currentCurrency="USD" held />);
  expect(field().disabled).toBe(true);
  expect(save().disabled).toBe(true);
});
