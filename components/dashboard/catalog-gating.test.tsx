import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  getCategory: vi.fn(),
  getCollection: vi.fn(),
  getMe: vi.fn(),
  getProduct: vi.fn(),
  getTaxSettings: vi.fn(),
  getVariantMatrix: vi.fn(),
  listCategories: vi.fn(),
  listCollections: vi.fn(),
  listDigitalAssets: vi.fn(),
  listInventoryLevels: vi.fn(),
  listMembershipTiers: vi.fn(),
  listProducts: vi.fn(),
  listSites: vi.fn(),
}));
const listLocations = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server", () => server);
vi.mock("@/lib/api/commerce", async (original) => ({
  ...(await original<typeof import("@/lib/api/commerce")>()),
  listLocations,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/catalog",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import CatalogPage from "@/app/(platform)/(dashboard)/dashboard/catalog/page";
import CategoryDetailPage from "@/app/(platform)/(dashboard)/dashboard/categories/[slug]/page";
import NewCategoryPage from "@/app/(platform)/(dashboard)/dashboard/categories/new/page";
import EditCollectionPage from "@/app/(platform)/(dashboard)/dashboard/collections/[id]/page";
import NewCollectionPage from "@/app/(platform)/(dashboard)/dashboard/collections/new/page";
import DeliveryPage from "@/app/(platform)/(dashboard)/dashboard/delivery/page";
import NewProductPage from "@/app/(platform)/(dashboard)/dashboard/products/new/page";
import ProductDetailPage from "@/app/(platform)/(dashboard)/dashboard/products/[slug]/page";

const now = "2026-12-23T12:00:00.000Z";
const site = { id: 1, name: "Atelier", slug: "atelier" };
const list = (...items: unknown[]) => ({ items, total: items.length, page: 1, limit: 100 });
const asset = {
  id: 4, siteId: 1, fileName: "zine.pdf", label: null, contentType: "application/pdf",
  sizeBytes: 2048, createdAt: now,
};
const product = {
  id: 10, siteId: 1, name: "Zine", slug: "zine", currency: "USD", priceCents: 1500, description: null,
  sku: null, stock: 3, availableStock: 3, continueSelling: false, stockTrackedBy: "product",
  taxable: true, images: [], enabled: true, addOns: [], suggestedProductIds: [], categoryId: null,
  requiresTierId: null, grantsTierId: null, grantsDurationDays: null, grantsRenewalInterval: "none",
  importSource: null, downloadLimit: null, downloadExpiryDays: null,
  digitalAssets: [{ ...asset, attachmentId: 8, assetId: 4, variantId: null }],
  licenceKeys: { total: 5, available: 2, takenBack: 0, owed: 0 },
};
const variant = {
  id: 20, title: "Large", optionValues: { Size: "Large" }, priceMinor: 1500, sku: "Z-L",
  inventoryPolicy: "deny", taxable: true, taxCode: null, inventoryLevels: [{ available: 7 }],
};
const collection = {
  id: 6, storeId: 1, title: "Winter", handle: "winter", description: null, type: "manual",
  publishedAt: null, productCount: 1,
};
const category = {
  id: 7, siteId: 1, name: "Prints", slug: "prints", description: null, parentId: null,
  imageUrl: null, enabled: true, productCount: 0,
};

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  listLocations.mockResolvedValue({ items: [{ id: 1, siteId: 1, name: "Berlin", isDefault: true }] });
  server.listSites.mockResolvedValue(list(site));
  server.listCategories.mockResolvedValue(list());
  server.listCollections.mockResolvedValue(list(collection));
  server.listProducts.mockResolvedValue(list());
  server.listInventoryLevels.mockResolvedValue(list());
  server.listMembershipTiers.mockResolvedValue(list());
  server.listDigitalAssets.mockResolvedValue({
    ...list(asset, { ...asset, id: 5, fileName: "other.zip" }),
    usage: { storageBytes: 0, deliveryBytes: 0, quota: null },
  });
  server.getTaxSettings.mockResolvedValue({ provider: "none" });
  server.getProduct.mockResolvedValue(product);
  server.getCollection.mockResolvedValue(collection);
  server.getCategory.mockResolvedValue(category);
  server.getVariantMatrix.mockResolvedValue({
    productId: 10, options: [{ name: "Size", position: 0, values: ["Large"] }], variants: [variant], removed: [],
  });
});

const none = Promise.resolve({});
const buttons = () =>
  screen.queryAllByRole("button").filter((b) => b.getAttribute("role") !== "switch").map((b) => b.textContent);
const links = () => screen.queryAllByRole("link").map((a) => a.textContent);
const usable = (el: HTMLElement) =>
  !(el as HTMLInputElement).disabled && !el.closest<HTMLFieldSetElement>("fieldset")?.disabled;
/** Every control a person could still type in or press. */
const usableFields = (root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLElement>("input, select, textarea, button")].filter(usable);
const show = async (page: Promise<React.ReactNode>) => {
  const ui = await page;
  await act(async () => {
    render(ui);
  });
};

describe.each([
  ["viewer", "active", false],
  ["commerce_manager", "active", false],
  ["owner", "expired", false],
  ["catalog_manager", "active", true],
])("a %s on an %s account", (role, state, canEdit) => {
  beforeEach(() => {
    server.getMe.mockResolvedValue({
      role, standing: { state }, storeIds: "all", org: { currency: "USD" },
    });
  });

  it(`${canEdit ? "can" : "cannot"} edit a product, its delivery and its variants, and always sees them`, async () => {
    await show(ProductDetailPage({ params: Promise.resolve({ slug: "zine" }), searchParams: none }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Zine");
    expect((screen.getByLabelText("Price for Large") as HTMLInputElement).value).toBe("15.00");
    expect(screen.getByText("2 left to sell")).toBeTruthy();
    expect(screen.getAllByText("zine.pdf").length).toBeGreaterThan(0);
    expect(links()).toContain("Translate");
    const edits = ["Save changes", "Duplicate", "Delete", "Save delivery policy", "Detach", "Attach file", "Add keys", "Save options", "Apply", "Save"];
    expect(edits.filter((name) => buttons().includes(name))).toEqual(canEdit ? edits : []);
    if (canEdit) expect(usable(screen.getByLabelText("Price for Large"))).toBe(true);
    else expect(usableFields()).toEqual([]);
  });

  it(`${canEdit ? "can" : "cannot"} edit a collection or a category, and always sees them`, async () => {
    await show(EditCollectionPage({ params: Promise.resolve({ id: "6" }) }));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Winter");
    expect(usableFields().length > 0).toBe(canEdit);
    expect(buttons().includes("Save")).toBe(canEdit);
    cleanup();
    await show(CategoryDetailPage({ params: Promise.resolve({ slug: "prints" }), searchParams: none }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Prints");
    expect(usableFields().length > 0).toBe(canEdit);
    expect(buttons().includes("Delete")).toBe(canEdit);
  });

  it.each([
    ["product", NewProductPage],
    ["category", NewCategoryPage],
    ["collection", NewCollectionPage],
  ])(`${canEdit ? "can" : "cannot"} create a %s`, async (what, Page) => {
    await show(Page());
    expect(buttons().includes(`Create ${what}`)).toBe(canEdit);
    expect(usableFields().length > 0).toBe(canEdit);
  });

  it(`${canEdit ? "can" : "cannot"} upload or delete files, and always sees them`, async () => {
    await show(DeliveryPage({ searchParams: none }));
    expect(screen.getByText("other.zip")).toBeTruthy();
    expect(buttons().includes("Upload asset")).toBe(canEdit);
    expect(buttons().filter((b) => b === "Delete")).toHaveLength(canEdit ? 2 : 0);
  });

  it(`${canEdit ? "is" : "is not"} offered new items on the catalog lists`, async () => {
    await show(CatalogPage({ searchParams: none }));
    expect(buttons().includes("Import CSV / scrape")).toBe(canEdit);
    expect(links().filter((l) => l === "New product")).toHaveLength(canEdit ? 2 : 0);
    cleanup();
    await show(CatalogPage({ searchParams: Promise.resolve({ tab: "categories" }) }));
    expect(links().filter((l) => l === "New category")).toHaveLength(canEdit ? 2 : 0);
    cleanup();
    await show(CatalogPage({ searchParams: Promise.resolve({ tab: "collections" }) }));
    expect(links().includes("Create collection")).toBe(canEdit);
    expect(buttons().includes("Publish")).toBe(canEdit);
  });
});
