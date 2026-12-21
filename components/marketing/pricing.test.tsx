import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { formatMinor } from "@markii/renderer/money";
import { expectedUnitAmountMinor } from "@/lib/billing/price-catalog";
import { planCatalog } from "@/lib/plans";
import Home from "@/app/(platform)/(marketing)/page";
import PricingPage from "@/app/(platform)/(marketing)/pricing/page";

afterEach(cleanup);

it("labels example sales and charges only for the portion above Starter’s threshold", () => {
  render(<Home />);
  const example = within(screen.getByText("Example sales · Starter plan").closest("figure")!);
  expect(example.getByText(/Illustrative sales, not profit/)).toBeTruthy();
  expect(example.getByText("$89.00")).toBeTruthy();
  fireEvent.click(example.getByRole("button", { name: "10" }));
  expect(example.getByText("$890.00")).toBeTruthy();
  expect(example.getByText("Markii sales fee (1.5% on $0.00)").nextElementSibling?.textContent).toBe("$0.00");
  fireEvent.click(example.getByRole("button", { name: "12" }));
  expect(example.getByText("$1,068.00")).toBeTruthy();
  expect(example.getByText("Markii sales fee (1.5% on $68.00)").nextElementSibling?.textContent).toBe("$1.02");
});

it("distinguishes the monthly equivalent from the actual annual charge on every plan", () => {
  render(<PricingPage />);
  const plans = planCatalog();
  const articles = screen.getAllByRole("article");
  expect(articles).toHaveLength(plans.length);
  for (const [index, plan] of plans.entries()) {
    const card = within(articles[index]);
    const annual = expectedUnitAmountMinor(plan.planId, "year");
    expect(card.getByText(formatMinor(plan.annualPerMonthMinor, "USD"))).toBeTruthy();
    expect(card.getByText(`${formatMinor(annual, "USD")} billed yearly`)).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
  expect(screen.queryByText(/billed yearly/)).toBeNull();
  for (const [index, plan] of plans.entries()) {
    const card = within(articles[index]);
    expect(card.getByText(formatMinor(plan.monthlyPriceMinor, "USD"))).toBeTruthy();
    expect(card.getByText(formatMinor(plan.gmvThresholdMinor, "USD"))).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
  expect(screen.getAllByText(/billed yearly/)).toHaveLength(plans.length);
});
