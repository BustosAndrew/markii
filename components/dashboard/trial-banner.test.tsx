import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TRIAL_BANNER_AUTO_DISMISS_MS,
  TrialBanner,
} from "./trial-banner";
import type { AccountStanding } from "@/lib/api/billing";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const expiredStanding: AccountStanding = {
  state: "expired",
  endedAt: "2026-10-03T00:00:00.000Z",
};

describe("TrialBanner", () => {
  it("can be dismissed manually via the dismiss button", () => {
    render(<TrialBanner standing={expiredStanding} />);

    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("auto-dismisses after 3 minutes if not dismissed manually", () => {
    vi.useFakeTimers();
    render(<TrialBanner standing={expiredStanding} />);

    expect(screen.getByRole("status")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(TRIAL_BANNER_AUTO_DISMISS_MS - 1);
    });
    expect(screen.getByRole("status")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole("status")).toBeNull();
  });
});
