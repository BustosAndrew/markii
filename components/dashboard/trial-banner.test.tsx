import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrialBanner as Banner } from "./trial-banner";
import type { AccountStanding } from "@/lib/api/billing";
import { closedNoticeFrom, readClosedNotice } from "@/lib/dismissed-notice";

const closedCookie = "markii-closed-notice-org_1";
let jar = "";

/** The page as the server and then the browser draw it, from whatever cookie is set. */
function TrialBanner({ standing, orgId = "org_1" }: { standing: AccountStanding; orgId?: string }) {
  return <Banner standing={standing} orgId={orgId} closedNotice={readClosedNotice(orgId)} />;
}

beforeEach(() => {
  // The test page is not under /dashboard, so a real jar would never hand the cookie back.
  jar = "";
  vi.spyOn(document, "cookie", "get").mockImplementation(() => jar);
  vi.spyOn(document, "cookie", "set").mockImplementation((cookie) => {
    const [pair] = cookie.split("; ");
    const others = jar.split("; ").filter((c) => c && c.split("=")[0] !== pair.split("=")[0]);
    jar = [...others, pair].join("; ");
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const expiredStanding: AccountStanding = {
  state: "expired",
  message: "Your free month has ended.",
  endedAt: "2026-10-03T00:00:00.000Z",
};

it("tells everyone in a closed account when it is deleted, and where to reopen it", () => {
  render(<TrialBanner standing={{ state: "closed", message: "", since: "2026-12-25T12:00:00.000Z", eraseAt: "2027-01-24T12:00:00.000Z" }} />);
  expect(screen.getByRole("status").textContent).toContain("2027");
  expect(screen.getByRole("link", { name: "Reopen it" }).getAttribute("href")).toBe("/dashboard/settings/account");
});

const trialing = (daysLeft: number): AccountStanding => ({
  state: "trialing",
  message: "",
  endsAt: "2026-10-03T00:00:00.000Z",
  daysLeft,
});

const pastDue = (
  step: "grace" | "restricted_growth",
  since = "2026-10-03T00:00:00.000Z",
): AccountStanding => ({
  state: "past_due",
  message: "",
  dunning: {
    step,
    since,
    day: step === "grace" ? 1 : 7,
    nextStep: step === "grace" ? "restricted_growth" : "restricted_writes",
    nextStepAt: "2026-10-10T00:00:00.000Z",
    holds: { growth: step !== "grace", writes: false, storefront: false },
  },
});

const dismiss = () =>
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));

describe("TrialBanner", () => {
  it("stays dismissed while the notice is no worse", () => {
    const { rerender } = render(<TrialBanner standing={trialing(20)} />);
    dismiss();
    rerender(<TrialBanner standing={trialing(19)} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    ["a trial reaching its last days", trialing(4), trialing(3)],
    ["a failing payment reaching its next step", pastDue("grace"), pastDue("restricted_growth")],
  ])("shows again after a dismissal: %s", (_name, before, after) => {
    const { rerender } = render(<TrialBanner standing={before} />);
    dismiss();
    rerender(<TrialBanner standing={after} />);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it.each([
    ["the free month", trialing(20)],
    ["an offline store", expiredStanding],
    ["a failing payment", pastDue("grace")],
  ])("stays closed after the page is reloaded: %s", (_name, standing) => {
    const page = render(<TrialBanner standing={standing} />);
    dismiss();
    page.unmount();

    // The server leaves it out too, or it would show for a moment on every load.
    const value = decodeURIComponent(jar.slice(closedCookie.length + 1));
    const closedNotice = closedNoticeFrom(
      { get: (name) => (name === closedCookie ? { value } : undefined) },
      "org_1",
    );
    expect(renderToString(<Banner standing={standing} orgId="org_1" closedNotice={closedNotice} />)).toBe("");
    render(<TrialBanner standing={standing} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("closes one notice, not the next one or another organization's", () => {
    const page = render(<TrialBanner standing={pastDue("grace")} />);
    dismiss();
    page.rerender(<TrialBanner standing={pastDue("grace")} orgId="org_2" />);
    expect(screen.getByRole("status")).toBeTruthy();
    page.rerender(<TrialBanner standing={pastDue("grace", "2027-10-03T00:00:00.000Z")} />);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("closes for this visit when cookies are blocked", () => {
    vi.spyOn(document, "cookie", "set").mockImplementation(() => {});
    render(<TrialBanner standing={expiredStanding} />);
    dismiss();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    ["trial end", expiredStanding, "2026-10-03T00:00:00.000Z"],
    ["next payment step", pastDue("grace"), "2026-10-10T00:00:00.000Z"],
  ])("moves from the server's date to the reader's without an error: %s", async (_name, standing, iso) => {
    const zone = process.env.TZ;
    const box = document.createElement("div");
    const errors: unknown[] = [];
    try {
      process.env.TZ = "UTC";
      box.innerHTML = renderToString(<TrialBanner standing={standing} />);
      expect(box.textContent).toContain("UTC");

      process.env.TZ = "America/Los_Angeles";
      const local = new Date(iso).toLocaleDateString();
      const root = await act(async () =>
        hydrateRoot(box, <TrialBanner standing={standing} />, {
          onRecoverableError: (error) => errors.push(error),
        }),
      );
      expect(errors).toEqual([]);
      expect(box.textContent).toContain(local);
      expect(box.textContent).not.toContain("UTC");
      act(() => root.unmount());
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it("can be dismissed manually via the dismiss button", () => {
    render(<TrialBanner standing={expiredStanding} />);

    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("never hides by itself", () => {
    vi.useFakeTimers();
    render(<TrialBanner standing={expiredStanding} />);

    act(() => {
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    });
    expect(screen.getByRole("status")).toBeTruthy();
  });
});
