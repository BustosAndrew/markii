import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const previewDiscounts = vi.fn();
vi.mock("@/lib/api/commerce", () => ({ previewDiscounts: (body: unknown) => previewDiscounts(body) }));

import { DiscountPreviewPanel } from "./discount-preview";

afterEach(() => {
  cleanup();
  previewDiscounts.mockReset();
});

const run = (currency: string, subtotal: string) => {
  render(<DiscountPreviewPanel sites={[{ id: 1, name: "Shop", currencies: [currency] }]} selectedSiteId={1} />);
  fireEvent.change(screen.getByLabelText("Codes"), { target: { value: "OLD" } });
  fireEvent.change(screen.getByLabelText(`Subtotal (${currency})`), { target: { value: subtotal } });
  fireEvent.click(screen.getByRole("button", { name: "Run preview" }));
};

const answer = {
  currency: "USD",
  applied: [],
  rejected: [{ code: "OLD", reason: { code: "expired", message: "This code has expired.", endsAt: "2026-01-01" } }],
  totalDiscountMinor: 0,
  lineDiscountsMinor: [0],
  subtotalMinor: 5000,
  subtotalAfterDiscountMinor: 5000,
  preview: true,
};

describe("DiscountPreviewPanel", () => {
  // The reason is an object; printed whole, React threw and took the page with it.
  it("says why a code was rejected", async () => {
    previewDiscounts.mockResolvedValue(answer);
    run("USD", "50.00");
    expect(await screen.findByText("This code has expired.")).toBeTruthy();
    expect(previewDiscounts).toHaveBeenCalledWith({ siteId: 1, codes: ["OLD"], subtotalMinor: 5000, currency: "USD" });
  });

  it("reads the subtotal in the store's own currency, which may have no cents", async () => {
    previewDiscounts.mockResolvedValue(answer);
    run("JPY", "5000");
    await waitFor(() => expect(previewDiscounts).toHaveBeenCalledWith({ siteId: 1, codes: ["OLD"], subtotalMinor: 5000, currency: "JPY" }));
  });
});
