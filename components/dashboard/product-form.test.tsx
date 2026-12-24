import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Product, Site } from "@/lib/api/types";
import { ProductForm } from "./product-form";

const update = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/api/products", () => ({
  createProduct: vi.fn(),
  updateProduct: update,
  deleteProduct: vi.fn(),
  duplicateProduct: vi.fn(),
  listProducts: vi.fn(),
}));

afterEach(() => {
  cleanup();
  update.mockReset();
});

const site = { id: 1, name: "Shop", slug: "shop" } as unknown as Site;
const product = (over: Partial<Product>) =>
  ({
    id: 5, siteId: 1, categoryId: null, name: "Loaf", slug: "loaf", description: null, priceCents: 500, currency: "USD",
    sku: null, stock: 3, availableStock: 3, continueSelling: false, stockTrackedBy: "product", taxable: true,
    images: [], enabled: true, addOns: [], suggestedProductIds: [],
    requiresTierId: null, grantsTierId: null, grantsDurationDays: null, grantsRenewalInterval: "none",
    ...over,
  }) as unknown as Product;

const show = (over: Partial<Product> = {}) => {
  const p = product(over);
  update.mockResolvedValue(p);
  const { container } = render(
    <ProductForm mode="edit" product={p} sites={[site]} categories={[]} tiers={[{ id: 9, name: "Gold", siteId: 1 }]} taxProviders={{ 1: "manual" }} canEdit />,
  );
  return () => fireEvent.submit(container.querySelector("form")!);
};

it("saves a product as not taxable", async () => {
  const save = show();
  const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Charge tax on this product" });
  expect(box.checked).toBe(true);
  fireEvent.click(box);
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0][1]).toMatchObject({ taxable: false });
});

it("leaves tax to the variants once there are any, and does not send it", async () => {
  const save = show({ stockTrackedBy: "variants" });
  expect(screen.queryByRole("checkbox", { name: "Charge tax on this product" })).toBeNull();
  expect(screen.getByText(/Tax is set per variant/)).toBeTruthy();
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0][1].taxable).toBeUndefined();
});

it("warns that a renewing membership needs Stripe Tax only while it is taxed", () => {
  show({ grantsTierId: 9, grantsRenewalInterval: "month" });
  expect(screen.getByText(/checkout will refuse the sale/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Charge tax on this product" }));
  expect(screen.queryByText(/checkout will refuse the sale/)).toBeNull();
});
