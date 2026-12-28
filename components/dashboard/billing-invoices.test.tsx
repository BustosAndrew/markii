import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { InvoicesResponse } from "@/lib/api/billing";
import { BillingInvoices, SalesFeeHistory } from "./billing-invoices";

/** Only Enterprise sees invoices, so the fee history must not speak of one unless something is owed on it. */

afterEach(cleanup);
const data = (feeMinor: number) =>
  ({
    invoices: [{ id: "in_1", number: "MK-1", status: "paid", totalMinor: 49900, currency: "USD", createdAt: "2026-12-01T00:00:00Z" }],
    assessments: [{ id: "a", periodStart: "2026-11-01T00:00:00Z", periodEnd: "2026-12-01T00:00:00Z", productClass: "physical", takenAtSaleMinor: 1250, feeMinor, currency: "USD", invoiced: true, stripeInvoiceItemId: null }],
  }) as unknown as InvoicesResponse;

it("shows what came out of sales, with no invoice in sight", () => {
  render(<SalesFeeHistory data={data(0)} />);
  expect(screen.getByText("$12.50")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/invoice|MK-1/i);
});

it("still says what is left to be invoiced", () => {
  render(<SalesFeeHistory data={data(300)} />);
  expect(screen.getByText("On your invoice")).toBeTruthy();
  expect(screen.getByText("$3.00")).toBeTruthy();
});

it("lists invoices beside the history for Enterprise", () => {
  render(<BillingInvoices data={data(0)} />);
  expect(screen.getByRole("link", { name: "MK-1" })).toBeTruthy();
  expect(screen.getByText("Monthly sales fee history")).toBeTruthy();
});
