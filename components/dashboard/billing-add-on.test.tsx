import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AddonResponse } from "@/lib/api/billing";
import { BillingAddOn } from "./billing-add-on";
import { DisputeResultsCard } from "./dispute-results";

/** Nothing is charged until the amount has been shown and agreed to (D166). */

const buy = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/billing", () => ({ buyAddOn: buy, removeAddOn: remove }));
afterEach(() => {
  cleanup();
  buy.mockReset();
  remove.mockReset();
});

const show = (over: Partial<AddonResponse> = {}, canEdit = true) =>
  render(
    <BillingAddOn
      canEdit={canEdit}
      addon={{
        addon: "chargebackAssist", label: "Chargeback Assist", entitled: false, includedInPlan: false, purchased: false,
        pricing: { monthlyPriceMinor: 1999, currency: "USD", interval: "year", renewalMinor: 23988 },
        availability: { code: "available", message: "" }, ...over,
      }}
    />,
  );

it("shows what is charged now and later before buying", async () => {
  buy.mockResolvedValueOnce({
    ok: true,
    result: {
      confirmed: false,
      preview: { amountDueMinor: 11412, currency: "USD", lines: [], nextChargeAt: null, taxMinor: 912 },
      renewal: { amountMinor: 23988, currency: "USD", interval: "year", at: "2027-06-28T00:00:00Z" },
    },
  });
  show();
  expect(screen.getByText(/\$239\.88 a year, plus any tax/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(await screen.findByText("$114.12")).toBeTruthy();
  expect(screen.getByText(/including \$9\.12 tax/)).toBeTruthy();
  expect(buy.mock.calls).toEqual([[false]]);

  buy.mockRejectedValueOnce(Object.assign(new Error("Your card was not charged and nothing changed."), { code: "CONFLICT", status: 409 }));
  fireEvent.click(screen.getByRole("button", { name: "Buy" }));
  expect((await screen.findByRole("alert")).textContent).toBeTruthy();
  expect(screen.queryByText(/is on/)).toBeNull();
});

it.each([
  ["included in the plan", { includedInPlan: true, entitled: true, availability: { code: "included", message: "" } }, "Part of your plan."],
  ["not on sale", { availability: { code: "not_on_sale", message: "Not available to buy yet." } }, "Not available to buy yet."],
  ["without a plan", { availability: { code: "plan_needed", message: "Choose a plan first." } }, "Choose a plan first."],
] as const)("offers no button when %s", (_name, over, words) => {
  show(over as Partial<AddonResponse>);
  expect(screen.getByText(words)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("offers no button to someone who cannot change billing", () => {
  show({}, false);
  expect(screen.queryByRole("button")).toBeNull();
});

it("removes it only after asking", async () => {
  remove.mockResolvedValue({ ok: true, result: { removed: true } });
  show({ purchased: true, entitled: true, availability: { code: "bought", message: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: "Remove" }).at(-1)!);
  expect(await screen.findByText(/unused days come off your next plan payment\./)).toBeTruthy();
});

it("shows the counts behind a win rate, and none before anything is decided", () => {
  const none = { from: "", won: 0, lost: 0, replied: { won: 0, lost: 0 }, unanswered: 0, open: 1, closed: 0, reasons: [], money: [] };
  const { rerender } = render(<DisputeResultsCard results={none} />);
  expect(screen.getByText("None has been decided yet.")).toBeTruthy();
  expect(document.body.textContent).not.toContain("%");
  rerender(
    <DisputeResultsCard
      results={{ ...none, won: 3, lost: 1, replied: { won: 3, lost: 0 }, unanswered: 1, reasons: [{ reason: null, won: 3, lost: 1, unanswered: 1 }], money: [{ currency: "USD", keptMinor: 9000, lostMinor: 1000 }] }}
    />,
  );
  expect(screen.getByText("3 of 4 (75%)")).toBeTruthy();
  expect(screen.getByText("$90.00 won, $10.00 lost")).toBeTruthy();
  expect(screen.getByText("No reason given")).toBeTruthy();
});
