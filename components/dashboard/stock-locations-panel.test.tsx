import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/types";
import { StockLocationsPanel } from "./stock-locations-panel";

const { invokeAction } = vi.hoisted(() => ({ invokeAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/actions", () => ({ invokeAction, dryRunAction: vi.fn() }));

const locations = [
  { id: 1, siteId: 4, name: "Main", isDefault: true },
  { id: 2, siteId: 4, name: "Annex", isDefault: false },
];
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("asks where the stock goes only when there is some, and then moves it", async () => {
  invokeAction
    .mockRejectedValueOnce(new ApiClientError(409, "CONFLICT", "There is still stock at Annex.", { units: 6, variants: 1 }))
    .mockResolvedValueOnce({ ok: true, result: { id: 2, name: "Annex", unitsMoved: 6, movedToLocationId: 1 } });
  render(<StockLocationsPanel siteId={4} locations={locations} canEdit />);
  expect(screen.getAllByRole("button", { name: "Remove" }), "the default cannot be removed").toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.queryByLabelText("Move its stock to")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove location" }));
  expect(((await screen.findByLabelText("Move its stock to")) as HTMLSelectElement).value).toBe("1");
  fireEvent.click(screen.getByRole("button", { name: "Move stock and remove" }));

  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Annex is removed. Its 6 units are now at Main."));
  expect(invokeAction.mock.calls.map((c) => [c[0], c[1]])).toEqual([
    ["inventory.removeLocation", { locationId: 2 }],
    ["inventory.removeLocation", { locationId: 2, moveStockToLocationId: 1 }],
  ]);
});

it("says why a location was not removed", async () => {
  invokeAction.mockRejectedValueOnce(new ApiClientError(409, "CONFLICT", "A checkout in progress is holding 1 unit from Annex.", { held: 1 }));
  render(<StockLocationsPanel siteId={4} locations={locations} canEdit />);
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove location" }));
  expect(await screen.findByText(/holding 1 unit/)).toBeTruthy();
});

it("offers nothing to change to someone who may only look", () => {
  render(<StockLocationsPanel siteId={4} locations={locations} canEdit={false} />);
  expect(screen.getByText("Annex")).toBeTruthy();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});
