import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { formatMinor } from "@markii/renderer/money";
import { expectedUnitAmountMinor } from "@/lib/billing/price-catalog";
import { planCatalog } from "@/lib/plans";
import Home from "@/app/(platform)/(marketing)/page";
import FeaturesPage from "@/app/(platform)/(marketing)/features/page";
import OverviewPage from "@/app/(platform)/(marketing)/overview/page";
import PricingPage from "@/app/(platform)/(marketing)/pricing/page";

afterEach(cleanup);

it.each([
  [Home, /Build a homepage for my cooking membership/],
  [FeaturesPage, /Build a homepage for my lamp collection/],
  [OverviewPage, /Build a homepage for my lamp collection/],
] as const)("offers manual design first and both optional AI examples on %s", (Page, scratchPrompt) => {
  render(<Page />);
  const choices = within(screen.getByRole("group", { name: "Example starting point" }));
  expect(choices.getByRole("button", { name: "By hand" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(choices.getByRole("button", { name: "AI + template" }));
  expect(screen.getByText(/Adapt the Studio template/)).toBeTruthy();
  fireEvent.click(choices.getByRole("button", { name: "AI from scratch" }));
  expect(screen.getByText(scratchPrompt)).toBeTruthy();
  fireEvent.click(choices.getByRole("button", { name: "By hand" }));
  expect(screen.getByText(/No AI required/)).toBeTruthy();
});

it("shows each stage of the example sale without requiring autoplay", () => {
  render(<Home />);
  const figure = screen.getByRole("figure", { name: "Example: from listing to sale" });
  const story = within(figure);
  const video = figure.querySelector("video")!;
  expect(story.getByText("Add a product")).toBeTruthy();
  fireEvent.click(story.getByRole("button", { name: "Discovery" }));
  expect(story.getByText("Shopper search")).toBeTruthy();
  expect(story.getByText("AI agent")).toBeTruthy();
  expect(video.currentTime).toBeGreaterThanOrEqual(4.4);
  fireEvent.click(story.getByRole("button", { name: "Sales" }));
  expect(story.getByText("2 paid orders")).toBeTruthy();
  expect(story.getByText("$178.00")).toBeTruthy();
  expect(video.currentTime).toBeGreaterThanOrEqual(7.8);
  fireEvent.click(story.getByRole("button", { name: "Play example" }));
  fireEvent.click(story.getByRole("button", { name: "Pause example" }));
  expect(story.getByRole("button", { name: "Sales" }).getAttribute("aria-pressed")).toBe("true");
  video.currentTime = 5;
  fireEvent.timeUpdate(video);
  expect(story.getByRole("button", { name: "Discovery" }).getAttribute("aria-pressed")).toBe("true");
  video.currentTime = 0.2;
  fireEvent.timeUpdate(video);
  expect(story.getByRole("button", { name: "Upload" }).getAttribute("aria-pressed")).toBe("true");
});

it("estimates the two sales fees independently and withholds a total for invalid amounts", () => {
  render(<PricingPage />);
  const digital = screen.getByLabelText("Downloads and memberships (USD)");
  expect(screen.getByText("$1.02")).toBeTruthy();
  fireEvent.change(digital, { target: { value: "1100" } });
  expect(screen.getByText("3% on $100.00 above the threshold = $3.00")).toBeTruthy();
  expect(screen.getByText("$4.02")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /growth/i }));
  expect(screen.getByText("$0.00")).toBeTruthy();
  fireEvent.change(digital, { target: { value: "-12" } });
  expect(digital.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("—")).toBeTruthy();
});

it("labels example sales and charges only for the portion above Starter’s threshold", () => {
  render(<Home />);
  const example = within(screen.getByText("Example sales · Starter plan").closest("figure")!);
  expect(example.getByText(/Illustrative sales, not profit/)).toBeTruthy();
  expect(example.getByText("Harbor lake print")).toBeTruthy();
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
