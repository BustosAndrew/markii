import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { planCatalog } from "@/lib/plans";
import { feePercent, planPrice } from "./price";
import { MarketingHeader } from "./site-header";
import { storeTypes } from "./store-types";
import DigitalDownloadsPage from "@/app/(platform)/(marketing)/sell/digital-downloads/page";
import MembershipsPage from "@/app/(platform)/(marketing)/sell/memberships/page";
import PhysicalProductsPage from "@/app/(platform)/(marketing)/sell/physical-products/page";

vi.mock("next/navigation", () => ({ usePathname: () => "/sell/memberships", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/api/org", () => ({ getMe: () => new Promise(() => {}) }));

afterEach(cleanup);

const pages = {
  "/sell/physical-products": { Page: PhysicalProductsPage, kind: "physical" },
  "/sell/digital-downloads": { Page: DigitalDownloadsPage, kind: "digital" },
  "/sell/memberships": { Page: MembershipsPage, kind: "digital" },
} as const;

/** Physical and digital sales are charged at different rates, so a page quoting the other one misprices the plan. */
it.each(storeTypes.map(({ href }) => href))("%s quotes its own sales fee on every plan and links to the other two", (href) => {
  const { Page, kind } = pages[href];
  const { container } = render(<Page />);
  for (const plan of planCatalog()) {
    expect(screen.getByText(
      `No sales fee on the first ${planPrice(plan.gmvThresholdMinor)} in 12 months, then ${feePercent(plan.overageRateBps[kind])} of sales above it.`,
    )).toBeTruthy();
  }
  for (const other of storeTypes) {
    expect(Boolean(container.querySelector(`a[href="${other.href}"]`))).toBe(other.href !== href);
  }
});

/** What Markii leaves to the merchant, or needs from them, is said before they sign up. */
it("says what each kind of store does not include", () => {
  render(<PhysicalProductsPage />);
  expect(screen.getByText(/doesn’t print labels or book carriers/)).toBeTruthy();
  cleanup();
  render(<DigitalDownloadsPage />);
  expect(screen.getByText(/can’t stop someone passing on a file/)).toBeTruthy();
  // Counting stock is the merchant's choice for a file or a membership (D61).
  expect(screen.getByText(/Files never sell out unless you want them to/)).toBeTruthy();
  cleanup();
  render(<MembershipsPage />);
  expect(screen.getByText(/you’ll need Stripe Tax/)).toBeTruthy();
  expect(screen.getByText(/Memberships never sell out unless you want them to/)).toBeTruthy();
});

it("shows a visitor how to join and only a member the lesson", () => {
  render(<MembershipsPage />);
  expect(screen.getByText(/Join with Kitchen Club monthly/)).toBeTruthy();
  expect(screen.queryByText(/Warm the oil/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Member" }));
  expect(screen.getByText(/Warm the oil/)).toBeTruthy();
  expect(screen.queryByText(/Join with Kitchen Club monthly/)).toBeNull();
});

it("opens one header menu at a time and returns focus on Escape", () => {
  render(<MarketingHeader />);
  const types = screen.getByRole("button", { name: "Store types" });
  const features = screen.getByRole("button", { name: "Features" });
  fireEvent.click(types);
  const menu = within(document.getElementById(types.getAttribute("aria-controls")!)!);
  expect(menu.getByRole("link", { name: "Paid memberships" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(features);
  expect(types.getAttribute("aria-expanded")).toBe("false");
  expect(features.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(features, { key: "Escape" });
  expect(features.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(features);
});
