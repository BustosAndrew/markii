import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { expectedUnitAmountMinor } from "@/lib/billing/price-catalog";
import { planCatalog } from "@/lib/plans";
import { feePercent, planPrice } from "./price";
import { chapters, cues, duration, storyFrame } from "./story-timeline";
import Home from "@/app/(platform)/(marketing)/page";
import FeaturesPage from "@/app/(platform)/(marketing)/features/page";
import PricingPage from "@/app/(platform)/(marketing)/pricing/page";

afterEach(cleanup);

it("offers manual design first and both optional AI examples", () => {
  render(<Home />);
  const choices = within(screen.getByRole("group", { name: "Example starting point" }));
  expect(choices.getByRole("button", { name: "By hand" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(choices.getByRole("button", { name: "AI + template" }));
  expect(screen.getByText(/Adapt the Studio template/)).toBeTruthy();
  fireEvent.click(choices.getByRole("button", { name: "AI from scratch" }));
  expect(screen.getByText(/Build a homepage for my cooking membership/)).toBeTruthy();
  fireEvent.click(choices.getByRole("button", { name: "By hand" }));
  expect(screen.getByText(/No AI required/)).toBeTruthy();
});

it("shows each stage of the example sale without requiring autoplay", () => {
  render(<Home />);
  const figure = screen.getByRole("figure", { name: "Example: from listing to sale" });
  const story = within(figure);
  expect(figure.querySelector("video")).toBeNull();
  expect(figure.querySelector("animateTransform")).toBeTruthy();
  const choose = (name: string) => {
    fireEvent.click(story.getByRole("button", { name }));
    const callouts = figure.querySelectorAll("[data-step]");
    expect(callouts).toHaveLength(1);
    expect(callouts[0].textContent).toBe(name);
  };

  choose("Shopper");
  expect(story.getByText("Paid by card")).toBeTruthy();
  expect(story.getByText("Cherry · $89.00")).toBeTruthy();
  choose("AI agent");
  expect(story.getByText(/Find an olive lamp under \$100/)).toBeTruthy();
  expect(story.getByText("Olive · $89.00")).toBeTruthy();
  expect(story.getByText("Paid by card")).toBeTruthy();
  choose("Orders");
  expect(story.getByText("2 paid orders")).toBeTruthy();
  expect(story.getByText("Cherry · Shopper")).toBeTruthy();
  expect(story.getByText("Olive · AI agent")).toBeTruthy();
  expect(story.getByText("$178.00")).toBeTruthy();

  expect(story.getByRole("button", { name: "Orders" }).getAttribute("aria-pressed")).toBe("true");
  // The panel is decorative, so a chosen chapter is also said aloud.
  expect(figure.querySelector("[aria-live]")!.textContent).toBe("Two paid orders total $178.00.");
  choose("Publish");
  expect(story.getByText("Live")).toBeTruthy();
});

it("says how much AI use each plan includes, and what the model does to it (D119)", () => {
  render(<PricingPage />);
  for (const amount of ["1 million", "3 million", "10 million"]) {
    expect(screen.getByText(`AI agents: ${amount} Sonnet tokens a month`)).toBeTruthy();
  }
  expect(screen.getByRole("rowheader", { name: "AI agents, Sonnet tokens a month" })).toBeTruthy();
  const answer = screen.getByText(/Every plan includes Markii’s AI agents/).textContent;
  expect(answer).toContain("1 million on Starter, 3 million on Growth and 10 million on Scale");
  expect(answer).toContain("20 times as many tokens with Haiku, or half as many with Opus");
  expect(answer).toContain("You aren’t charged extra");
});

it("replays the selected vector chapter from its start and can pause", () => {
  render(<Home />);
  const story = within(screen.getByRole("figure", { name: "Example: from listing to sale" }));
  fireEvent.click(story.getByRole("button", { name: "AI agent" }));
  expect(story.getByText("Paid by card")).toBeTruthy();
  fireEvent.click(story.getByRole("button", { name: "Play example" }));
  expect(story.getByText(/Checking prices and stock/)).toBeTruthy();
  expect(story.queryByText("Olive · $89.00")).toBeNull();
  fireEvent.click(story.getByRole("button", { name: "Pause example" }));
  expect(story.getByRole("button", { name: "Play example" })).toBeTruthy();
});

it("keeps the panel on the SVG timeline through the two payments and loop boundary", () => {
  expect(storyFrame(1.15)).toMatchObject({ step: 0, cue: 1 });
  expect(storyFrame(4.1)).toMatchObject({ step: 1, cue: 1 });
  expect(storyFrame(6.5)).toMatchObject({ step: 2, cue: 1 });
  expect(storyFrame(7.85)).toMatchObject({ step: 2, cue: 2 });
  expect(storyFrame(9.2)).toMatchObject({ step: 2, cue: 2 });
  expect(storyFrame(9.25)).toMatchObject({ step: 3 });
  expect(storyFrame(duration)).toEqual({ step: 0, cue: 0, progress: 0 });
  // Both payments have reached the laptop before the panel totals them.
  expect(chapters[3].start).toBeGreaterThan(cues.secondOrder);
});

it("estimates one fee from both kinds of sale and withholds a total for invalid amounts", () => {
  render(<PricingPage />);
  const digital = screen.getByLabelText("Downloads and memberships (USD)");
  // $1,568 is $1,068 over: $727.44 of it prints and $340.56 downloads.
  expect(screen.getByText("1.5% on $727.44 above the threshold = $10.91")).toBeTruthy();
  expect(screen.getByText("3% on $340.56 above the threshold = $10.22")).toBeTruthy();
  expect(screen.getByText("$21.13")).toBeTruthy();
  fireEvent.change(digital, { target: { value: "0" } });
  expect(screen.getByText("1.5% on $568.00 above the threshold = $8.52")).toBeTruthy();
  expect(screen.getByText("$8.52")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /growth/i }));
  expect(screen.getByText("$0.00")).toBeTruthy();
  fireEvent.change(digital, { target: { value: "-12" } });
  expect(digital.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("—")).toBeTruthy();
});

it("explains AI shopping without technical detail, which only the developer section shows", () => {
  const { container, unmount } = render(<Home />);
  expect(screen.getByText("Review and pay $42.00")).toBeTruthy();
  expect(container.textContent).not.toMatch(/llms\.txt|structured data|schema\.org|\bAPI\b/i);
  unmount();

  const features = render(<FeaturesPage />).container;
  for (const section of features.querySelectorAll("section")) {
    if (section.id !== "developers") expect(section.textContent).not.toMatch(/llms\.txt|structured data|x402|\bAPI\b/i);
  }
  expect(within(features.querySelector<HTMLElement>("#developers")!).getByRole("button", { name: "AI agent" })).toBeTruthy();
});

it("gives every section in the features menu somewhere to land", () => {
  const { container } = render(<FeaturesPage />);
  const links = within(screen.getByRole("navigation", { name: "Jump to a feature" })).getAllByRole("link");
  expect(links).toHaveLength(7);
  for (const link of links) expect(container.querySelector(link.getAttribute("href")!)).toBeTruthy();
});

/** Markii does no fulfillment, so the steps a merchant does themselves must say so. */
it("says who does each delivery step and shows any step on request", () => {
  render(<Home />);
  const pack = screen.getByRole("button", { name: /^Pack it/ });
  expect(pack.textContent).toMatch(/^Pack itYou/);
  fireEvent.click(pack);
  expect(pack.getAttribute("aria-current")).toBe("step");
  expect(screen.getByRole("button", { name: /^An order comes in/ }).getAttribute("aria-current")).toBeNull();
  expect(screen.getByRole("button", { name: "Play the delivery animation" })).toBeTruthy();
});

it("offers Enterprise by contact, with no price of its own", () => {
  render(<PricingPage />);
  const enterprise = screen.getByRole("heading", { name: "Enterprise" }).closest("div")!.parentElement!;
  expect(within(enterprise).getByRole("link", { name: /Contact us/ }).getAttribute("href")).toBe("/contact");
  expect(enterprise.textContent).not.toMatch(/\$/);
});

it("distinguishes the monthly equivalent from the actual annual charge on every plan", () => {
  render(<PricingPage />);
  const plans = planCatalog();
  const articles = screen.getAllByRole("article");
  expect(articles).toHaveLength(plans.length);
  for (const [index, plan] of plans.entries()) {
    const card = within(articles[index]);
    const annual = expectedUnitAmountMinor(plan.planId, "year");
    expect(card.getByText(planPrice(plan.annualPerMonthMinor))).toBeTruthy();
    expect(card.getByText(`${planPrice(annual)} billed yearly`)).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
  expect(screen.queryByText(/billed yearly/)).toBeNull();
  for (const [index, plan] of plans.entries()) {
    const card = within(articles[index]);
    expect(card.getByText(planPrice(plan.monthlyPriceMinor))).toBeTruthy();
    for (const [kind, rate] of [["Physical goods", plan.overageRateBps.physical], ["Downloads and memberships", plan.overageRateBps.digital]] as const) {
      expect(card.getByText(kind).nextElementSibling?.textContent).toBe(`${feePercent(rate)} of sales above it`);
    }
    expect(card.getByText(`No sales fee on your first ${planPrice(plan.gmvThresholdMinor)} each year`)).toBeTruthy();
  }
  // Phones get one shared table instead of the cards; it must quote the same prices.
  const table = within(screen.getByRole("table", { name: "Compare plans" }));
  for (const plan of plans) expect(table.getByText(planPrice(plan.monthlyPriceMinor))).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
  for (const plan of plans) expect(table.getByText(planPrice(expectedUnitAmountMinor(plan.planId, "year")))).toBeTruthy();
  expect(screen.getAllByText(/^\$.* billed yearly$/)).toHaveLength(plans.length);
});
