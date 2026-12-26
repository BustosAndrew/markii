import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThresholdMeter } from "@/components/dashboard/threshold-meter";
import type { UsageResponse } from "@/lib/api/billing";

afterEach(cleanup);

const meter = (productClass: "physical" | "digital", overageRateBps: number) => ({
  productClass,
  yearNetSalesMinor: 40_000_00,
  overageRateBps,
});

describe("the threshold meter", () => {
  /** 0.25% was shown as 0.3%: a rate the merchant is not charged. */
  it("shows each fee rate exactly", () => {
    render(
      <ThresholdMeter
        usage={{
          currency: "USD",
          state: "below",
          thresholdMinor: 100_000_00,
          yearNetSalesMinor: 80_000_00,
          period: { start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" },
          byClass: [meter("physical", 25), meter("digital", 150)],
          billingStatus: { charging: true, reason: "" },
        } as unknown as UsageResponse}
      />,
    );
    expect(screen.getByText(/0\.25% above/)).toBeTruthy();
    expect(screen.getByText(/1\.5% above/)).toBeTruthy();
    expect(screen.queryByText(/0\.3%/)).toBeNull();
    /** One bar for both kinds, from the total (D120). */
    expect(screen.getByText("$80,000.00")).toBeTruthy();
    expect([...document.querySelectorAll<HTMLElement>("[style]")].map((el) => el.style.width)).toEqual(["80%"]);
  });
});
