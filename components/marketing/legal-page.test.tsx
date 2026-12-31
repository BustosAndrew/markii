import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import PrivacyPage from "@/app/(platform)/(marketing)/privacy/page";
import RefundsPage from "@/app/(platform)/(marketing)/refunds/page";
import TermsPage from "@/app/(platform)/(marketing)/terms/page";
import { CLOSED_FOR_DAYS } from "@/lib/billing/standing";
import { DOCUMENT_KEEP_DAYS, PAGE_VIEW_MONTHS, STRIPE_CONTENT_DAYS } from "@/lib/retention";
import { legalPages } from "./legal-page";
import { MarketingFooter } from "./site-footer";

afterEach(cleanup);

it.each([["/terms", TermsPage], ["/privacy", PrivacyPage], ["/refunds", RefundsPage]] as const)(
  "%s lists every section it holds, and links to the other two",
  (href, Page) => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(legalPages.find((p) => p.href === href)!.title);
    const contents = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(new Set(contents.map((a) => a.getAttribute("href"))).size).toBe(contents.length);
    for (const link of contents) {
      const section = document.getElementById(link.getAttribute("href")!.slice(1))!;
      expect(within(section).getByRole("heading", { level: 2 }).textContent).toBe(link.textContent);
    }
    for (const other of legalPages.filter((p) => p.href !== href)) {
      expect(screen.getAllByRole("link", { name: other.title }).length).toBeGreaterThan(0);
    }
  },
);

/** A policy is a promise, so its periods are the ones the deletion jobs use. */
it("states the periods Markii really keeps things for", () => {
  render(<PrivacyPage />);
  const text = document.getElementById("keeping")!.textContent!;
  for (const period of [`${CLOSED_FOR_DAYS} days`, `${PAGE_VIEW_MONTHS} months`, `${STRIPE_CONTENT_DAYS} days`, `${DOCUMENT_KEEP_DAYS} days`]) {
    expect(text).toContain(period);
  }
});

it("reaches all three from the footer", () => {
  render(<MarketingFooter />);
  for (const { href, label } of legalPages) expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(href);
});
