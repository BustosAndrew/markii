import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShippingRate, ShippingZone } from "@/lib/api/tax-shipping";

const api = vi.hoisted(() => ({
  createShippingRate: vi.fn(),
  createShippingZone: vi.fn(),
  deleteShippingRate: vi.fn(),
  deleteShippingZone: vi.fn(),
  updateShippingRate: vi.fn(),
  updateShippingZone: vi.fn(),
}));
vi.mock("@/lib/api/tax-shipping", () => api);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard/settings/shipping",
}));

import { ShippingSettings } from "./shipping-settings";

/**
 * What a shopper is charged for delivery. Before this screen could edit a rate,
 * a mistyped price could only be fixed by deleting the whole zone, and every
 * rate was labelled "Flat" whatever it was.
 */

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(api)) fn.mockResolvedValue({});
});

const rate = (over: Partial<ShippingRate> = {}): ShippingRate => ({
  id: 7,
  zoneId: 3,
  name: "Standard",
  type: "flat",
  currency: "USD",
  priceMinor: 599,
  minWeightGrams: null,
  maxWeightGrams: null,
  minSubtotalMinor: null,
  maxSubtotalMinor: null,
  enabled: true,
  position: 0,
  ...over,
});

const show = (rates: ShippingRate[], zone: Partial<ShippingZone> = {}, currencies = ["USD"], canEdit = true) =>
  render(
    <ShippingSettings
      sites={[{ id: 1, name: "Shop", currencies }]}
      siteId={1}
      canEdit={canEdit}
      zones={[{ id: 3, siteId: 1, name: "Domestic", countries: ["US"], provinces: [], rates, ...zone }]}
    />,
  );

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("shipping rates", () => {
  it("keeps rates visible without offering edits to read-only staff", () => {
    show([rate()], {}, ["USD"], false);
    expect(screen.getByText("Standard")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sends only the corrected price, in the currency's own minor unit", async () => {
    show([rate()]);
    click("Edit Standard");
    expect((screen.getByLabelText("Price (USD)") as HTMLInputElement).value).toBe("5.99");
    type("Price (USD)", "6.50");
    click("Save rate");
    await waitFor(() => expect(api.updateShippingRate).toHaveBeenCalledWith({ rateId: 7, priceMinor: 650 }));

    cleanup();
    show([rate({ priceMinor: 500, currency: "JPY" })], {}, ["JPY"]);
    click("Edit Standard");
    expect((screen.getByLabelText("Price (JPY)") as HTMLInputElement).value).toBe("500");
    type("Price (JPY)", "650");
    click("Save rate");
    await waitFor(() => expect(api.updateShippingRate).toHaveBeenLastCalledWith({ rateId: 7, priceMinor: 650 }));
  });

  /** Checkout applies every limit whatever the type, so one left behind hides the rate from shoppers. */
  it("clears the old type's limits when the type changes", async () => {
    show([rate({ type: "weight_based", maxWeightGrams: 1000 })]);
    click("Edit Standard");
    type("How it is charged", "flat");
    click("Save rate");
    await waitFor(() =>
      expect(api.updateShippingRate).toHaveBeenCalledWith({ rateId: 7, type: "flat", maxWeightGrams: null }),
    );
  });

  it("leaves limits this form does not show alone, and shows them in the list", async () => {
    show([rate({ maxSubtotalMinor: 10000 })]);
    expect(screen.getByText("$5.99 · orders up to $100.00")).toBeTruthy();
    click("Edit Standard");
    type("Rate name", "Ground");
    click("Save rate");
    await waitFor(() => expect(api.updateShippingRate).toHaveBeenCalledWith({ rateId: 7, name: "Ground" }));
  });

  it("adds a free-over rate at price zero, and refuses limits the wrong way round", async () => {
    show([]);
    click("Add a rate");
    type("Rate name", "Free delivery");
    type("How it is charged", "free_over_threshold");
    click("Add rate");
    expect(await screen.findByText(/order total that makes shipping free/)).toBeTruthy();
    expect(api.createShippingRate).not.toHaveBeenCalled();

    type(/Free from order total/, "50");
    click("Add rate");
    await waitFor(() =>
      expect(api.createShippingRate).toHaveBeenCalledWith({
        zoneId: 3,
        name: "Free delivery",
        type: "free_over_threshold",
        currency: "USD",
        priceMinor: 0,
        enabled: true,
        minSubtotalMinor: 5000,
      }),
    );

    // The button is back only once the save has finished, not when it was sent.
    fireEvent.click(await screen.findByRole("button", { name: "Add a rate" }));
    type("Rate name", "Heavy");
    type("How it is charged", "weight_based");
    type("Price (USD)", "20");
    type(/From weight/, "5000");
    type(/Up to weight/, "1000");
    click("Add rate");
    expect(await screen.findByText(/would never apply/)).toBeTruthy();
    expect(api.createShippingRate).toHaveBeenCalledTimes(1);
  });

  it("warns when every rate is switched off, because checkout refuses those orders", () => {
    show([rate({ enabled: false })]);
    expect(screen.getByText(/No active rates/)).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
  });

  it("keeps each rate in its own currency, and says which one has none", async () => {
    show([rate(), rate({ id: 8, name: "Yamato", priceMinor: 800, currency: "JPY" })], {}, ["USD", "JPY", "EUR"]);
    expect(screen.getByText("$5.99")).toBeTruthy();
    expect(screen.getByText("¥800")).toBeTruthy();
    expect(screen.getByText(/priced in EUR, and no active rate in it/)).toBeTruthy();

    click("Add a rate");
    type("Rate name", "Post");
    type("For orders in", "JPY");
    type("Price (JPY)", "650");
    click("Add rate");
    await waitFor(() =>
      expect(api.createShippingRate).toHaveBeenCalledWith({
        zoneId: 3, name: "Post", type: "flat", currency: "JPY", priceMinor: 650, enabled: true,
      }),
    );
  });

  it("deletes one rate, not its zone", async () => {
    show([rate()]);
    click("Delete Standard");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/refuse orders there/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete rate" }));
    await waitFor(() => expect(api.deleteShippingRate).toHaveBeenCalledWith({ rateId: 7 }));
    expect(api.deleteShippingZone).not.toHaveBeenCalled();
  });
});

describe("shipping zones", () => {
  it("shows a state limit, and keeps it through a rename", async () => {
    show([rate()], { provinces: ["CA", "OR"] });
    expect(screen.getByText("US · only CA, OR")).toBeTruthy();
    click("Edit zone");
    const article = screen.getByRole("article", { name: "Domestic" });
    fireEvent.change(within(article).getByLabelText("Zone name"), { target: { value: "West" } });
    click("Save zone");
    await waitFor(() =>
      expect(api.updateShippingZone).toHaveBeenCalledWith({
        zoneId: 3,
        name: "West",
        countries: ["US"],
        provinces: ["CA", "OR"],
      }),
    );
  });
});
