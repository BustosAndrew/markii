import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Site } from "@/lib/api/types";
import { SiteControls } from "./site-controls";

const { updateSite, deleteSite, siteDeletionImpact } = vi.hoisted(() => ({
  updateSite: vi.fn(),
  deleteSite: vi.fn(),
  siteDeletionImpact: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/api/sites", () => ({ updateSite, deleteSite, siteDeletionImpact, deploySite: vi.fn() }));

const site = (paymentProviders: Site["paymentProviders"]) =>
  ({ id: 7, slug: "tea", name: "Tea", status: "live", newOrderEmails: true, alertStaffIds: [] as string[], lowStockEmailAt: 5, abandonedCartDays: 30, themeId: "studio", paymentProviders }) as unknown as Site;

beforeEach(() => {
  updateSite.mockImplementation(async (_slug, body) => ({ ...site({ x402: false, stripe: true }), ...body }));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("lets agents pay by card until the merchant refuses, and keeps the rails when they do", async () => {
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  const toggle = screen.getByRole("switch", { name: /AI agents can pay by card/ });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(updateSite).toHaveBeenCalledWith("tea", { paymentProviders: { x402: false, stripe: true, agentCheckout: false } }),
  );
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
});

it("does not offer the choice while the store takes no cards", () => {
  render(<SiteControls site={site({ x402: true, stripe: false })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  expect(screen.queryByText("AI agents can pay by card")).toBeNull();
});

it("does not offer x402 while it is on hold, whatever the store had chosen", () => {
  render(<SiteControls site={site({ x402: true, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  expect(screen.queryByText(/x402|USDC/)).toBeNull();
});

const nothing = {
  products: 0,
  customers: 0,
  orders: 0,
  blogPosts: 0,
  formSubmissions: 0,
  soldLicenceKeys: 0,
  renewingMemberships: 0,
};

it("lets a store stop emailing the merchant about orders", async () => {
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  const toggle = screen.getByRole("switch", { name: /New order emails/ });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith("tea", { newOrderEmails: false }));
});

it("names the inbox order emails go to, and links to changing it only for who can", () => {
  const { rerender } = render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  expect(screen.getByText(/orders@tea\.example each time an order comes in/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Change this email/ })).toBeNull();
  rerender(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" canChangeOrderEmail maxCartDays={180} />);
  expect(screen.getByRole("link", { name: /Change this email/ }).getAttribute("href")).toBe("/dashboard/billing#billing-email");
  rerender(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail={null} maxCartDays={180} />);
  expect(screen.getByText(/your organization’s billing email each time/)).toBeTruthy();
});

it("sends the store's emails to the team members chosen, and says so", async () => {
  const people = [
    { id: "s1", name: "Anna", email: "anna@tea.example" },
    { id: "s2", name: "Bo", email: "bo@tea.example" },
  ];
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" canChangeOrderEmail maxCartDays={180} people={people} />);
  const group = screen.getByRole("group", { name: "Who gets these emails" });
  const save = within(group).getByRole("button", { name: "Save" });
  expect(within(group).getByText(/With nobody chosen, they go to orders@tea\.example/)).toBeTruthy();
  expect(save.hasAttribute("disabled")).toBe(true);

  fireEvent.click(within(group).getByRole("checkbox", { name: /Bo/ }));
  fireEvent.click(save);
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith("tea", { alertStaffIds: ["s2"] }));
  expect(await screen.findByText(/Email bo@tea\.example each time an order comes in/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Change this email/ })).toBeNull();
});

it("drops somebody who left from the choice, and does not guess when the team cannot be read", () => {
  const chosen = { ...site({ x402: false, stripe: true }), alertStaffIds: ["gone"] };
  const { rerender } = render(<SiteControls site={chosen} canEdit orderEmail="orders@tea.example" maxCartDays={180} people={[]} />);
  expect(screen.getByText(/orders@tea\.example each time an order comes in/)).toBeTruthy();
  rerender(<SiteControls site={chosen} canEdit orderEmail="orders@tea.example" maxCartDays={180} people={null} />);
  expect(screen.getByText(/Your team could not be loaded/)).toBeTruthy();
});

it("says what deleting a website takes with it before anyone can miss it", async () => {
  siteDeletionImpact.mockResolvedValue({ ...nothing, products: 12, customers: 1, orders: 40, soldLicenceKeys: 3 });
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(screen.getByRole("status").textContent).toContain("Counting");
  expect(await screen.findByText("12 products")).toBeTruthy();
  expect(screen.getByText("1 customer")).toBeTruthy();
  expect(screen.getByText("3 licence keys customers have bought")).toBeTruthy();
  expect(screen.getByRole("dialog").textContent).toContain("no longer be able to open or refund any of its 40 orders");
  // Nothing about what the store does not have.
  expect(screen.queryByText(/blog post|form message|membership/)).toBeNull();
  expect(siteDeletionImpact).toHaveBeenCalledWith(7);
  expect(deleteSite).not.toHaveBeenCalled();

  deleteSite.mockResolvedValue({ deleted: true, id: 7 });
  fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
  await waitFor(() => expect(deleteSite).toHaveBeenCalledWith("tea"));
});

it("names the losses in words when they could not be counted", async () => {
  siteDeletionImpact.mockRejectedValue(new Error("offline"));
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByText(/couldn’t count/)).toBeTruthy();
});

it("lets a merchant choose how long abandoned carts are kept, within the plan's limit", async () => {
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  const days = screen.getByLabelText("Delete abandoned carts") as HTMLInputElement;
  const save = within(days.form!).getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(days.value).toBe("30");
  expect(screen.getByText("From 7 to 180 days on your plan.")).toBeTruthy();
  for (const refused of ["30", "6", "181", "", "60.5", "-60"]) {
    fireEvent.change(days, { target: { value: refused } });
    expect(save.disabled, refused).toBe(true);
  }
  fireEvent.change(days, { target: { value: "180" } });
  fireEvent.click(save);
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith("tea", { abandonedCartDays: 180 }));
});

it("shows what applies when the plan now allows less than was chosen", () => {
  const chosen = { ...site({ x402: false, stripe: true }), abandonedCartDays: 365 };
  render(<SiteControls site={chosen} canEdit orderEmail="orders@tea.example" maxCartDays={90} />);
  expect((screen.getByLabelText("Delete abandoned carts") as HTMLInputElement).value).toBe("90");
  expect(screen.getByText(/You chose 365, which is more than your plan allows now/)).toBeTruthy();
});

it("lets a merchant choose how few left is low, down to only when sold out, or no email at all", async () => {
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit orderEmail="orders@tea.example" maxCartDays={180} />);
  const left = () => screen.getByLabelText(/Running low means/) as HTMLInputElement;
  const save = () => within(left().form!).getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(left().value).toBe("5");
  for (const refused of ["5", "", "-1", "2.5", "10001"]) {
    fireEvent.change(left(), { target: { value: refused } });
    expect(save().disabled, refused).toBe(true);
  }
  fireEvent.change(left(), { target: { value: "0" } });
  fireEvent.click(save());
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith("tea", { lowStockEmailAt: 0 }));
  // 0 is a choice, not off.
  const toggle = screen.getByRole("switch", { name: /Low stock emails/ });
  await waitFor(() => expect(left().value).toBe("0"));
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith("tea", { lowStockEmailAt: null }));
  await waitFor(() => expect(screen.queryByLabelText(/Running low means/)).toBeNull());
});

it("takes an address for customer replies, and says plainly who they see without one", async () => {
  render(<SiteControls site={{ ...site({ x402: false, stripe: true }), contactEmail: null }} canEdit orderEmail="owner@tea.example" maxCartDays={180} />);
  expect(screen.getByText(/Left empty, replies go to owner@tea.example, which customers can then see/)).toBeTruthy();
  const field = screen.getByLabelText("Email for customer replies");
  const save = () => within(field.closest("form")!).getByRole("button", { name: "Save" });
  expect(save()).toHaveProperty("disabled", true);
  fireEvent.change(field, { target: { value: " help@tea.example " } });
  fireEvent.click(save());
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith("tea", { contactEmail: "help@tea.example" }));

  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Email for customer replies").value).toBe("help@tea.example"));
  fireEvent.change(screen.getByLabelText("Email for customer replies"), { target: { value: "" } });
  fireEvent.click(within(screen.getByLabelText("Email for customer replies").closest("form")!).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(updateSite).toHaveBeenLastCalledWith("tea", { contactEmail: null }));
});
