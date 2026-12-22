import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(platform)/(marketing)/overview/page";

/** Next's own hook re-renders on `replaceState`; here the test re-renders by hand. */
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/overview");
});

const toggle = () => within(screen.getByRole("group", { name: "Do you already have an online store?" }));

it("shows a first store by default and a move when asked, keeping the choice in the address", () => {
  window.history.replaceState(null, "", "/overview");
  const { rerender } = render(<OverviewPage />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/first online store/);
  expect(screen.queryByText(/Shopify or WooCommerce store URL/)).toBeNull();

  fireEvent.click(toggle().getByRole("button", { name: "Yes, I’m moving it" }));
  expect(window.location.search).toBe("?store=moving");
  rerender(<OverviewPage />);
  expect(toggle().getByRole("button", { name: "Yes, I’m moving it" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Move your store/);

  fireEvent.click(toggle().getByRole("button", { name: "No, this is my first" }));
  expect(window.location.search).toBe("");
});

/** Someone who closes the old store on our say-so must know what the import leaves behind. */
it("tells a moving merchant what the import does not bring", () => {
  window.history.replaceState(null, "", "/overview?store=moving");
  render(<OverviewPage />);
  expect(screen.getByText(/doesn’t include past orders, customer accounts or subscriptions/)).toBeTruthy();
  expect(screen.getByText(/photos still load from your old store/)).toBeTruthy();
});
