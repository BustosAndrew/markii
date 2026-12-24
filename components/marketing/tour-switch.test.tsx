import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(platform)/(marketing)/overview/page";
import DigitalDownloadsPage from "@/app/(platform)/(marketing)/sell/digital-downloads/page";
import MembershipsPage from "@/app/(platform)/(marketing)/sell/memberships/page";
import PhysicalProductsPage from "@/app/(platform)/(marketing)/sell/physical-products/page";
import { storeTypes } from "./store-types";

/** Next's own hook re-renders on `replaceState`; here the test re-renders by hand. */
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const pages = [
  { name: "physical products", Page: PhysicalProductsPage, scratch: /pack and ship/, move: /shop that ships/ },
  { name: "digital downloads", Page: DigitalDownloadsPage, scratch: /people can download/, move: /Move your download shop/ },
  { name: "memberships", Page: MembershipsPage, scratch: /Sell access/, move: /Bring your members/ },
];
const toggle = () => within(screen.getByRole("group", { name: "Do you already have an online store?" }));
const title = () => screen.getByRole("heading", { level: 1 }).textContent;

it.each(pages)("explains $name from scratch by default and a move when asked, keeping the choice in the address", ({ Page, scratch, move }) => {
  const { container, rerender } = render(<Page />);
  expect(title()).toMatch(scratch);

  fireEvent.click(toggle().getByRole("button", { name: "Yes, I’m moving it" }));
  expect(window.location.search).toBe("?store=moving");
  rerender(<Page />);
  expect(toggle().getByRole("button", { name: "Yes, I’m moving it" }).getAttribute("aria-pressed")).toBe("true");
  expect(title()).toMatch(move);
  // Someone moving stays on that half when they look at another kind of store.
  expect(container.querySelectorAll('a[href^="/sell/"][href$="?store=moving"]')).toHaveLength(2);

  fireEvent.click(toggle().getByRole("button", { name: "No, this is my first" }));
  expect(window.location.search).toBe("");
});

/** Someone who closes the old store on our say-so must know what does not come with them. */
it.each([
  ["physical products", PhysicalProductsPage, [/doesn’t include past orders, customer accounts or subscriptions/, /If any photos couldn’t be copied/]],
  ["digital downloads", DigitalDownloadsPage, [/can’t bring the files behind your listings/, /Past orders stay behind/, /usually shows as sold out/]],
  ["memberships", MembershipsPage, [/can’t import customer accounts, saved cards or subscriptions/, /Posts and pages don’t come over/]],
] as const)("tells someone moving %s what the import does not bring", (_name, Page, warnings) => {
  window.history.replaceState(null, "", "?store=moving");
  render(<Page />);
  for (const warning of warnings) expect(screen.getByText(warning)).toBeTruthy();
});

it("leads from the overview to both halves of every kind of store", () => {
  const { container } = render(<OverviewPage />);
  expect(screen.queryByRole("group")).toBeNull();
  for (const { href } of storeTypes) {
    expect(container.querySelector(`a[href="${href}"]`)).toBeTruthy();
    expect(container.querySelector(`a[href="${href}?store=moving"]`)).toBeTruthy();
  }
});
