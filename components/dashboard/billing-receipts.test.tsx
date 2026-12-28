import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { Invoice, InvoicesResponse } from "@/lib/api/billing";
import { BillingReceipts, PaymentDue } from "./billing-receipts";

afterEach(cleanup);
const invoice = (over: Partial<Invoice>): Invoice => ({
  id: "in_1", number: "MK-1", status: "paid", currency: "USD", totalMinor: 1900, amountPaidMinor: 1900, amountDueMinor: 0,
  createdAt: "2026-12-01T12:00:00Z", periodStart: null, periodEnd: null, hostedInvoiceUrl: "https://invoice.stripe.com/i/1", invoicePdfUrl: null, lines: [], ...over,
});
const response = (invoices: Invoice[], invoicesState: InvoicesResponse["invoicesState"] = null) => ({ invoices, invoicesState, assessments: [] }) as unknown as InvoicesResponse;
const open = invoice({ id: "in_2", status: "open", amountPaidMinor: 0, amountDueMinor: 4900, hostedInvoiceUrl: "https://invoice.stripe.com/i/2" });

it("lists what was paid, and nothing that was not", () => {
  render(<BillingReceipts data={response([open, invoice({}), invoice({ id: "in_3", amountPaidMinor: 0 }), invoice({ id: "in_4", status: "void" })])} />);
  const links = screen.getAllByRole("link");
  expect(links.map((l) => l.getAttribute("href"))).toEqual(["https://invoice.stripe.com/i/1"]);
  expect(document.body.textContent).toContain("$19.00");
  expect(document.body.textContent).not.toMatch(/invoice/i);
});

it("tells none yet from could not load", () => {
  const { rerender } = render(<BillingReceipts data={response([], { code: "not_subscribed", message: "" })} />);
  expect(screen.getByText(/No receipts yet/)).toBeTruthy();
  rerender(<BillingReceipts data={response([], { code: "unavailable", message: "" })} />);
  expect(screen.getByText(/could not be loaded/)).toBeTruthy();
  expect(screen.queryByText(/No receipts yet/)).toBeNull();
});

it("offers to pay only a renewal that failed", () => {
  const { rerender } = render(<PaymentDue invoices={[open, invoice({})]} status="past_due" />);
  expect(screen.getByText("$49.00 is due")).toBeTruthy();
  expect(screen.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["https://invoice.stripe.com/i/2"]);
  for (const status of ["active", "incomplete", undefined]) {
    rerender(<PaymentDue invoices={[open]} status={status} />);
    expect(screen.queryByRole("link")).toBeNull();
  }
  rerender(<PaymentDue invoices={[open]} status="unpaid" />);
  expect(screen.getByRole("link", { name: /Pay now/ })).toBeTruthy();
});
