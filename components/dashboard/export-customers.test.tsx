import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExportCustomers } from "./export-customers";

const { exportCustomers } = vi.hoisted(() => ({ exportCustomers: vi.fn() }));
vi.mock("@/lib/api/commerce", () => ({ exportCustomers }));

const saved: Blob[] = [];
beforeEach(() => {
  saved.length = 0;
  URL.createObjectURL = vi.fn((b: Blob) => (saved.push(b), "blob:x")) as never;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const start = () => {
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
};

it("saves the customers on screen, once the merchant has read what the file holds", async () => {
  exportCustomers.mockResolvedValue({ ok: true, result: { fileName: "c.csv", customers: 2, csv: "id\r\n1\r\n" } });
  render(<ExportCustomers filters={{ q: "jo", siteId: 7 }} total={2} />);
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  expect(screen.getByRole("dialog").textContent).toContain("names, emails and phone numbers");
  expect(exportCustomers).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(exportCustomers).toHaveBeenCalledWith({ q: "jo", siteId: 7 });
  expect(saved[0].size).toBe(3 + "id\r\n1\r\n".length);
});

it("saves nothing and says so when it is refused", async () => {
  exportCustomers.mockRejectedValue(new Error("No customers match, so there is nothing to export."));
  render(<ExportCustomers filters={{}} total={2} />);
  start();
  expect(await screen.findByText(/No customers match/)).toBeTruthy();
  expect(saved).toHaveLength(0);
});

it("says what to do about a list too long to export, instead of offering it", () => {
  render(<ExportCustomers filters={{}} total={10_001} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText(/10,000 customers at most/)).toBeTruthy();
});
