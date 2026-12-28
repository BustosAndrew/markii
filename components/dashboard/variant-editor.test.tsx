import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VariantMatrix } from "@/lib/api/commerce";
import { VariantEditor } from "./variant-editor";

const { invokeAction, apiGet } = vi.hoisted(() => ({ invokeAction: vi.fn(), apiGet: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// The service itself runs, so what reaches the server is what is checked.
vi.mock("@/lib/api/actions", () => ({ invokeAction, dryRunAction: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet, apiPost: vi.fn() }));

const variant = (id: number, size: string) => ({
  id, productId: 1, title: size, optionValues: { Size: size }, sku: null, barcode: null, priceMinor: 1000, compareAtMinor: null,
  costMinor: null, weightGrams: null, requiresShipping: true, taxable: true, taxCode: null, imageId: null,
  inventoryPolicy: "deny" as const, inventoryLevels: [], position: 0,
});
const matrix = (extra: Partial<VariantMatrix> = {}): VariantMatrix => ({
  productId: 1, options: [{ name: "Size", position: 0, values: ["S", "M"] }], variants: [variant(1, "S"), variant(2, "M")], removed: [], ...extra,
});
const after = matrix({
  options: [{ name: "Size", position: 0, values: ["S"] }], variants: [variant(1, "S")],
  removed: [{ id: 2, title: "M", optionValues: { Size: "M" }, removedAt: "2026-12-26T00:00:00.000Z" }],
});

beforeEach(() => {
  apiGet.mockImplementation(async (path: string) =>
    path === "/api/locations" ? { items: [{ id: 4, siteId: 1, name: "Annex", isDefault: false }, { id: 9, siteId: 1, name: "Main", isDefault: true }] } : after,
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const show = (m = matrix()) => render(<VariantEditor productId={1} siteId={1} currency="USD" matrix={m} canEdit />);

it("adjusts stock at the main location unless another is picked, in the form the action accepts", async () => {
  invokeAction.mockResolvedValue({ ok: true });
  show();
  fireEvent.change(await screen.findByLabelText("Stock adjustment for S"), { target: { value: "5" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]);
  await waitFor(() =>
    expect(invokeAction).toHaveBeenCalledWith("inventory.adjust", { variantId: 1, locationId: 9, delta: 5, reason: "Adjusted in the dashboard" }, undefined),
  );
});

it("moves stock between two locations, counting what a checkout holds as not there", async () => {
  invokeAction.mockResolvedValue({ ok: true });
  const m = matrix();
  m.variants[1].inventoryLevels = [{ locationId: 9, available: 5, committed: 2 }];
  show(m);
  fireEvent.change(await screen.findByLabelText("Variant"), { target: { value: "2" } });
  expect(screen.getByText("3 of M can be moved from Main.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Units"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() =>
    expect(invokeAction).toHaveBeenCalledWith("inventory.moveStock", { fromLocationId: 9, toLocationId: 4, items: [{ variantId: 2, quantity: 3 }] }, undefined),
  );
});

it("says what came off sale, and lists it with how to sell it again", async () => {
  invokeAction.mockResolvedValue({
    ok: true, result: { productId: 1, created: 0, kept: 1, removed: [{ id: 2, title: "M" }], restored: [], stockCleared: false },
  });
  show();
  fireEvent.click(screen.getByRole("button", { name: "Save options" }));
  expect((await screen.findByRole("status")).textContent).toBe("Off sale: M.");
  expect(screen.getByText("Off sale (1)")).toBeTruthy();
  expect(screen.getByText("Size: M")).toBeTruthy();
  expect(screen.queryByLabelText("Price for M")).toBeNull();
});

it("says when stock has to be entered again", async () => {
  invokeAction.mockResolvedValue({
    ok: true, result: { productId: 1, created: 0, kept: 2, removed: [], restored: [{ id: 1, title: "S" }, { id: 2, title: "M" }], stockCleared: true },
  });
  show();
  fireEvent.click(screen.getByRole("button", { name: "Save options" }));
  expect((await screen.findByRole("status")).textContent).toMatch(/Back on sale: S, M\..*back at 0/);
});

it("warns about a small default price and explains a changed renewing price", () => {
  render(<VariantEditor productId={1} siteId={1} currency="USD" matrix={matrix()} canEdit renewing />);
  const warning = /Stripe refuses card payments under about/;
  const note = /Members who already renew keep the price they joined at/;
  const defaultPrice = screen.getByLabelText("Default price for new variants (USD)");
  fireEvent.change(defaultPrice, { target: { value: "0.20" } });
  expect(screen.getByText(warning)).toBeTruthy();
  fireEvent.change(defaultPrice, { target: { value: "0" } });
  expect(screen.queryByText(warning)).toBeNull();

  expect(screen.queryByText(note)).toBeNull();
  fireEvent.change(screen.getByLabelText("Price for S"), { target: { value: "12.00" } });
  expect(screen.getAllByText(note)).toHaveLength(1);
});

it("saves a variant's regular price and barcode, and refuses a sale that is not one", async () => {
  invokeAction.mockResolvedValue({ ok: true });
  show();
  const save = () => fireEvent.click(screen.getAllByRole("button", { name: "Save" }).at(0)!);
  fireEvent.change(await screen.findByLabelText("Regular price for S"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Barcode for S"), { target: { value: "SHELF-4" } });
  expect(screen.getByText(/Not a barcode number/)).toBeTruthy();
  save();
  expect(await screen.findByText(/has to be above the price/)).toBeTruthy();
  expect(invokeAction).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Regular price for S"), { target: { value: "15" } });
  fireEvent.change(screen.getByLabelText("Barcode for S"), { target: { value: "4006381333931" } });
  save();
  await waitFor(() => expect(invokeAction).toHaveBeenCalled());
  expect(invokeAction.mock.calls[0]).toEqual([
    "catalog.updateVariant",
    expect.objectContaining({ variantId: 1, priceMinor: 1000, compareAtMinor: 1500, barcode: "4006381333931" }),
    undefined,
  ]);
});
