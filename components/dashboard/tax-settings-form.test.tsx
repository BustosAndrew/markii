import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaxSettings } from "@/lib/api/tax-shipping";

const updateTaxSettings = vi.fn(async (body: Record<string, unknown>) => ({ ok: true, result: body }));
vi.mock("@/lib/api/tax-shipping", () => ({ updateTaxSettings: (body: Record<string, unknown>) => updateTaxSettings(body) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard/settings/tax" }));

import { TaxSettingsForm } from "./tax-settings-form";

afterEach(() => {
  cleanup();
  updateTaxSettings.mockClear();
});

const settings = {
  siteId: 1, provider: "manual", pricesIncludeTax: false, defaultTaxCode: null, registrations: [],
  operational: { ok: true }, stripeTax: { missing: [], activeRegistrations: 0 },
  manualRates: [{ country: "US", province: "NY", rateBps: 887.5, name: "New York City" }],
} as unknown as TaxSettings;

const saveWith = (percent?: string) => {
  render(<TaxSettingsForm sites={[{ id: 1, name: "Shop" }]} siteId={1} settings={settings} currency="USD" canEdit />);
  const box = screen.getByLabelText("Rate (%)") as HTMLInputElement;
  expect(box.value).toBe("8.875");
  if (percent) fireEvent.change(box, { target: { value: percent } });
  fireEvent.click(screen.getByRole("button", { name: /save/i }));
};

/** 8.875% used to be saved as 8.88%, and shoppers were charged that (D137). */
describe("TaxSettingsForm", () => {
  it.each([[undefined, 887.5], ["9.975", 997.5], ["7,7", 770]])("saves %s as %d basis points", async (typed, rateBps) => {
    saveWith(typed);
    await waitFor(() => expect(updateTaxSettings).toHaveBeenCalled());
    expect(updateTaxSettings.mock.calls[0][0].manualRates).toMatchObject([{ rateBps }]);
  });

  it("refuses a rate it would have to round", async () => {
    saveWith("8.87512");
    expect(await screen.findByText(/valid percentage, like 8\.875/)).toBeTruthy();
    expect(updateTaxSettings).not.toHaveBeenCalled();
  });
});
