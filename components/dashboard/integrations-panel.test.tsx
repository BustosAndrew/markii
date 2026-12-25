import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { GoogleIntegration, GoogleSyncPage, IntegrationsResponse } from "@/lib/api/integrations";
import { IntegrationsPanel } from "./integrations-panel";

const { syncGoogle, putGoogle } = vi.hoisted(() => ({ syncGoogle: vi.fn(), putGoogle: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/integrations", () => ({ syncGoogle, putGoogle, disconnectIntegration: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const connected: GoogleIntegration = { status: "connected", merchantId: "123", country: "GB", lastSyncAt: null };
const show = (google: GoogleIntegration) =>
  render(<IntegrationsPanel initial={{ google } as IntegrationsResponse} defaultCountry="CA" blocked={null} />);
const page = (over: Partial<GoogleSyncPage>): GoogleSyncPage => ({
  synced: 0, failed: 0, skipped: [], problems: [], stopped: null, total: 450, nextCursor: null, ...over,
});

it("keeps going until every product is sent, and says what was left out", async () => {
  syncGoogle
    .mockResolvedValueOnce(page({ synced: 199, skipped: [{ reason: "No photo, which Google requires", count: 1 }], nextCursor: 200 }))
    .mockResolvedValueOnce(page({ synced: 198, skipped: [{ reason: "No photo, which Google requires", count: 2 }], nextCursor: 400 }))
    .mockResolvedValueOnce(page({ synced: 49, failed: 1, problems: [{ productId: 9, name: "Mug", message: "Invalid image" }] }));
  show(connected);
  fireEvent.click(screen.getByRole("button", { name: "Sync products" }));
  expect(await screen.findByText("Finished. 446 of 450 products sent to Google.")).toBeTruthy();
  expect(syncGoogle.mock.calls.map((c) => c[0])).toEqual([undefined, 200, 400]);
  expect(screen.getByText("No photo, which Google requires: 3")).toBeTruthy();
  expect(screen.getByText("Mug: Invalid image")).toBeTruthy();
});

it("does not call a stopped sync finished, and continues from where it stopped", async () => {
  syncGoogle
    .mockResolvedValueOnce(page({ synced: 200, nextCursor: 200 }))
    .mockResolvedValueOnce(page({ synced: 10, nextCursor: 210, stopped: "Wait a minute, then continue." }))
    .mockResolvedValueOnce(page({ synced: 240 }));
  show(connected);
  fireEvent.click(screen.getByRole("button", { name: "Sync products" }));
  expect(await screen.findByText("Wait a minute, then continue.")).toBeTruthy();
  expect(screen.getByText("Stopped after 210 of 450 products.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continue sync" }));
  expect(await screen.findByText("Finished. 450 of 450 products sent to Google.")).toBeTruthy();
  expect(syncGoogle).toHaveBeenLastCalledWith(210);
});

it("offers the organization's country, and sends what connecting needs", async () => {
  putGoogle.mockResolvedValue(connected);
  show({ status: "not_connected", merchantId: null, country: null, lastSyncAt: null });
  expect((screen.getByLabelText(/Country you sell in/) as HTMLInputElement).value).toBe("CA");
  fireEvent.change(screen.getByLabelText("Merchant ID"), { target: { value: "123" } });
  fireEvent.change(screen.getByLabelText("Google account email"), { target: { value: "owner@tea.example" } });
  fireEvent.change(screen.getByLabelText("Service account JSON"), { target: { value: "{}" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect Google" }));
  await waitFor(() =>
    expect(putGoogle).toHaveBeenCalledWith({ merchantId: "123", country: "CA", developerEmail: "owner@tea.example", serviceAccountJson: "{}" }),
  );
});

it("changes the country without asking for the key again", async () => {
  putGoogle.mockResolvedValue({ ...connected, country: "IE" });
  show(connected);
  fireEvent.change(screen.getByLabelText(/Country you sell in/), { target: { value: "ie" } });
  fireEvent.click(screen.getByRole("button", { name: "Update connection" }));
  await waitFor(() => expect(putGoogle).toHaveBeenCalledWith({ merchantId: "123", country: "IE" }));
});
