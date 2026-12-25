import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MAX_EXPORT_ROWS } from "@/lib/csv";
import { ExportCsv } from "./export-csv";

afterEach(cleanup);

it("downloads the file while it fits", () => {
  render(<ExportCsv href="/api/x/export?q=a" total={MAX_EXPORT_ROWS} />);
  const link = screen.getByRole("link", { name: "Export CSV" });
  expect(link.getAttribute("href")).toBe("/api/x/export?q=a");
  expect(link.hasAttribute("download")).toBe(true);
});

it("says what to do instead of offering a download the server will refuse", () => {
  render(<ExportCsv href="/api/x/export" total={MAX_EXPORT_ROWS + 1} />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(/10,000 orders at most.*shorter date range/)).toBeTruthy();
});
