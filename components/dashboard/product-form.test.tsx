import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError, type Product, type Site } from "@/lib/api/types";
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
  expect(screen.getByText(/Tax, delivery and weight are set per variant/)).toBeTruthy();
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

const count = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: "Keep count of stock" })!;
const shown = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: "Show shoppers how many are left" });

it("lets a merchant stop counting stock, or keep the count to themselves", async () => {
  const save = show({ trackStock: true, showStock: true });
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Stock" }).value).toBe("3");
  fireEvent.click(shown()!);
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0][1]).toMatchObject({ trackStock: true, showStock: false });

  await vi.waitFor(() => expect(count().disabled).toBe(false));
  fireEvent.click(count());
  // Nothing to count, so nothing to type and nothing to show.
  expect(screen.queryByRole("textbox", { name: "Stock" })).toBeNull();
  expect(shown()).toBeNull();
  expect(screen.getByText(/Not counted/)).toBeTruthy();
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1][1]).toMatchObject({ trackStock: false });
});

it("stops counting when a product with no stock becomes a membership, unless the merchant says otherwise", () => {
  show({ trackStock: true, showStock: true, stock: 0, availableStock: 0 });
  expect(count().checked).toBe(true);
  fireEvent.change(screen.getByLabelText("Grants tier"), { target: { value: "9" } });
  expect(count().checked).toBe(false);
  fireEvent.click(count());
  expect(count().checked).toBe(true);
  expect(screen.getByRole("textbox", { name: "Stock" })).toBeTruthy();
});

it("keeps counting a membership that has a number of places", () => {
  show({ trackStock: true, showStock: true, stock: 20 });
  fireEvent.change(screen.getByLabelText("Grants tier"), { target: { value: "9" } });
  expect(count().checked).toBe(true);
});

const delivery = () => screen.queryByRole<HTMLSelectElement>("combobox", { name: "Delivery" });

it("says how a product is delivered, and leaves one that never said alone (D88)", async () => {
  const save = show({ requiresShipping: null, weightGrams: null });
  expect(delivery()!.value).toBe("");
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0][1]).not.toHaveProperty("requiresShipping");

  await vi.waitFor(() => expect(delivery()!.disabled).toBe(false));
  fireEvent.change(delivery()!, { target: { value: "ships" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Weight in grams (optional)" }), { target: { value: "1.5" } });
  save();
  expect(screen.getByText(/whole grams/)).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "Weight in grams (optional)" }), { target: { value: "450" } });
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1][1]).toMatchObject({ requiresShipping: true, weightGrams: 450 });
});

it("clears the weight of something with nothing to ship, and leaves variants to themselves", async () => {
  const save = show({ requiresShipping: true, weightGrams: 450 });
  fireEvent.change(delivery()!, { target: { value: "none" } });
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0][1]).toMatchObject({ requiresShipping: false, weightGrams: null });
  cleanup();
  show({ stockTrackedBy: "variants" });
  expect(delivery()).toBeNull();
});

it("says existing renewing members keep their price when the membership price changes (D93)", () => {
  const note = /Members who already renew keep the price they joined at/;
  show({ grantsTierId: 9, grantsRenewalInterval: "month" });
  expect(screen.queryByText(note)).toBeNull();
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "8.00" } });
  expect(screen.getByText(note)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "5.00" } });
  expect(screen.queryByText(note)).toBeNull();

  cleanup();
  show();
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "8.00" } });
  expect(screen.queryByText(note)).toBeNull();
});

it("leaves stock out of a save that did not change it, so a sale meanwhile stands", async () => {
  const save = show({ trackStock: true });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Fresh" } });
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0][1]).not.toHaveProperty("stock");
});

it("sends a typed count with the one it replaces, and asks again if that has moved", async () => {
  const save = show({ trackStock: true });
  update.mockRejectedValueOnce(new ApiClientError(409, "CONFLICT", "Stock changed from 3 to 1 while you were editing.", { reason: "stock_changed", stock: 1 }));
  fireEvent.change(screen.getByLabelText("Stock"), { target: { value: "10" } });
  save();
  expect(await screen.findByText(/Stock changed from 3 to 1/)).toBeTruthy();
  expect(update.mock.calls[0][1]).toMatchObject({ stock: 10, stockWas: 3 });
  expect((screen.getByLabelText("Stock") as HTMLInputElement).value).toBe("10");
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1][1]).toMatchObject({ stock: 10, stockWas: 1 });
});

it("puts a product on sale, and refuses a regular price that is not above the price", async () => {
  const save = show();
  const regular = screen.getByLabelText<HTMLInputElement>("Regular price (USD)");
  fireEvent.change(regular, { target: { value: "5" } });
  save();
  expect(await screen.findByText(/has to be above the price/)).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
  fireEvent.change(regular, { target: { value: "7.50" } });
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0][1]).toMatchObject({ priceCents: 500, compareAtMinor: 750 });
});

it("leaves the regular price to the variants once there are any", async () => {
  const save = show({ stockTrackedBy: "variants" });
  expect(screen.queryByLabelText("Regular price (USD)")).toBeNull();
  save();
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0][1]).not.toHaveProperty("compareAtMinor");
});
