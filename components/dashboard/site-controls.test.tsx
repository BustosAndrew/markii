import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Site } from "@/lib/api/types";
import { SiteControls } from "./site-controls";

const updateSite = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/api/sites", () => ({ updateSite, deleteSite: vi.fn(), deploySite: vi.fn() }));

const site = (paymentProviders: Site["paymentProviders"]) =>
  ({ slug: "tea", name: "Tea", status: "live", themeId: "studio", paymentProviders }) as Site;

beforeEach(() => {
  updateSite.mockImplementation(async (_slug, body) => ({ ...site({ x402: false, stripe: true }), ...body }));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("lets agents pay by card until the merchant refuses, and keeps the rails when they do", async () => {
  render(<SiteControls site={site({ x402: false, stripe: true })} canEdit />);
  const toggle = screen.getByRole("switch", { name: /AI agents can pay by card/ });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(updateSite).toHaveBeenCalledWith("tea", { paymentProviders: { x402: false, stripe: true, agentCheckout: false } }),
  );
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
});

it("does not offer the choice while the store takes no cards", () => {
  render(<SiteControls site={site({ x402: true, stripe: false })} canEdit />);
  expect(screen.queryByText("AI agents can pay by card")).toBeNull();
});
