import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { EnterpriseTerms, PlanCatalogItem, SubscriptionResponse } from "@/lib/api/billing";
import { planCatalog } from "@/lib/plans";
import { BillingPlanPicker } from "./billing-plan-picker";
import { FeeCollectionForm } from "./fee-collection-form";

const update = vi.hoisted(() => vi.fn());
const collect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/billing", () => ({
  updateSubscription: update,
  cancelSubscription: vi.fn(),
  setFeeCollection: collect,
}));

afterEach(() => {
  cleanup();
  update.mockReset();
  collect.mockReset();
});

const terms: EnterpriseTerms = {
  monthlyPriceMinor: 49_900,
  gmvThresholdMinor: 50_000_000,
  overageRateBps: { physical: 25, digital: 50 },
  storeLimit: 40,
  media: { storageGb: 1000, monthlyEgressGb: 5000 },
};
const show = (enterpriseTerms: EnterpriseTerms | null) =>
  render(
    <BillingPlanPicker
      plans={planCatalog() as unknown as PlanCatalogItem[]}
      currency="USD"
      pricingNote=""
      subscription={
        {
          planId: "scale",
          enterpriseTerms,
          subscription: null,
          subscriptionState: { code: "not_subscribed", message: "No plan yet.", charging: false },
        } as unknown as SubscriptionResponse
      }
    />,
  );

it("sends a merchant without terms to contact Markii, and shows no Enterprise price", () => {
  show(null);
  expect(screen.getByRole("link", { name: /Enterprise/ }).getAttribute("href")).toBe("/contact");
  expect(screen.queryByRole("heading", { name: "Enterprise" })).toBeNull();
});

it("shows the agreed terms, and always asks for them monthly", async () => {
  update.mockResolvedValue({ ok: false });
  show(terms);
  const card = within(screen.getByRole("heading", { name: "Enterprise" }).closest("article")!);
  fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
  expect(card.getByText("$499")).toBeTruthy();
  expect(card.getByText("Physical goods above it").nextElementSibling?.textContent).toBe("0.25%");
  expect(card.getByText("Digital goods above it").nextElementSibling?.textContent).toBe("0.5%");
  fireEvent.click(card.getByRole("button", { name: "Choose Enterprise" }));
  await vi.waitFor(() =>
    expect(update).toHaveBeenCalledWith({ planId: "enterprise", interval: "month" }),
  );
});

it("offers nothing to buy or cancel on a plan Markii gives", () => {
  render(
    <BillingPlanPicker
      plans={planCatalog() as unknown as PlanCatalogItem[]}
      currency="USD"
      pricingNote=""
      subscription={
        {
          planId: "enterprise",
          planGivenAt: "2026-12-31T00:00:00.000Z",
          enterpriseTerms: null,
          entitlements: { storeLimit: 50, staffSeatLimit: null, media: { storageGb: 1000 } },
          /** The plan they paid for before, still running out. */
          subscription: { planId: "enterprise", entitlesPlan: true, cancelAtPeriodEnd: true },
          subscriptionState: { code: "given", message: "You pay nothing for it.", charging: false },
        } as unknown as SubscriptionResponse
      }
    />,
  );
  expect(screen.getByRole("heading", { name: "Enterprise" })).toBeTruthy();
  expect(screen.getByText("No charge")).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(document.body.textContent).not.toMatch(/\$/);
});

it("saves the choice of a monthly invoice", async () => {
  collect.mockResolvedValue({ ok: true, result: { note: "On your invoice from now on." } });
  render(<FeeCollectionForm collection="per_sale" />);
  fireEvent.click(screen.getByRole("radio", { name: /On a monthly invoice/ }));
  expect(await screen.findByText("On your invoice from now on.")).toBeTruthy();
  expect(collect).toHaveBeenCalledWith("invoice");
});
