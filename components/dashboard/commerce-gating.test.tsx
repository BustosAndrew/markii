import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  getDiscount: vi.fn(),
  getMe: vi.fn(),
  getTaxSettings: vi.fn(),
  listDiscounts: vi.fn(),
  listSites: vi.fn(),
}));
vi.mock("@/lib/api/server", () => server);
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  usePathname: () => "/dashboard/settings/tax",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
/** An async server component, which this renderer cannot draw. */
vi.mock("@/components/dashboard/settings-shell", () => ({
  SettingsShell: ({ children }: { children: React.ReactNode }) => children,
}));

import DiscountDetailPage from "@/app/(platform)/(dashboard)/dashboard/discounts/[id]/page";
import NewDiscountPage from "@/app/(platform)/(dashboard)/dashboard/discounts/new/page";
import DiscountsPage from "@/app/(platform)/(dashboard)/dashboard/discounts/page";
import SettingsTaxPage from "@/app/(platform)/(dashboard)/dashboard/settings/tax/page";

const discount = {
  id: 3,
  siteId: 1,
  title: "Winter sale",
  code: "WINTER",
  type: "percentage",
  percentageBps: 1500,
  valueMinor: null,
  appliesToScope: "order",
  appliesToIds: [],
  enabled: true,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  usedCount: 0,
  totalDiscountedMinor: 0,
  exhausted: false,
  status: "active",
};
const site = { id: 1, name: "Atelier", slug: "atelier" };

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  server.listSites.mockResolvedValue({ items: [site, { ...site, id: 2, name: "Second" }] });
  server.getDiscount.mockResolvedValue(discount);
  server.listDiscounts.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
  server.getTaxSettings.mockResolvedValue({
    siteId: 1,
    provider: "manual",
    defaultTaxCode: null,
    pricesIncludeTax: false,
    manualRates: [{ country: "US", province: "CA", rateBps: 825, name: null }],
    operational: { ok: true },
    stripeTax: null,
    disclaimer: "Not tax advice.",
    updatedAt: null,
  });
});

const as = (role: string, state: string) =>
  server.getMe.mockResolvedValue({ role, standing: { state }, org: { currency: "USD" } });
const button = (name: string) => screen.queryByRole("button", { name });
/** Whether the browser would let someone type here: its own flag, or a disabled fieldset around it. */
const locked = (label: string) =>
  (screen.getByLabelText(label) as HTMLInputElement).closest("fieldset")!.disabled;

describe.each([
  ["viewer", "active", false],
  ["catalog_manager", "active", false],
  ["owner", "expired", false],
  ["commerce_manager", "active", true],
])("a %s on an %s account", (role, state, canEdit) => {
  beforeEach(() => {
    as(role, state);
  });

  it(`${canEdit ? "can" : "cannot"} edit a discount, and always sees it`, async () => {
    render(await DiscountDetailPage({ params: Promise.resolve({ id: "3" }) }));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Winter sale");
    expect(locked("Title")).toBe(!canEdit);
    expect(button("Save changes") !== null).toBe(canEdit);
    expect(button("Delete") !== null).toBe(canEdit);
    expect(screen.queryByText(/Editing discounts is unavailable/) !== null).toBe(!canEdit);
  });

  it(`is ${canEdit ? "" : "not "}offered a new discount`, async () => {
    render(await DiscountsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryAllByRole("link", { name: "Create discount" })).toHaveLength(canEdit ? 2 : 0);
    cleanup();
    render(await NewDiscountPage());
    expect(button("Create discount") !== null).toBe(canEdit);
  });

  it(`${canEdit ? "can" : "cannot"} edit tax, and can always switch storefront`, async () => {
    render(await SettingsTaxPage({ searchParams: Promise.resolve({}) }));
    expect((screen.getByLabelText("Rate (%)") as HTMLInputElement).value).toBe("8.25");
    expect(locked("Rate (%)")).toBe(!canEdit);
    expect(button("Save tax settings") !== null).toBe(canEdit);
    const store = screen.getByLabelText("Storefront") as HTMLSelectElement;
    expect(store.disabled || store.closest("fieldset") !== null).toBe(false);
  });
});
