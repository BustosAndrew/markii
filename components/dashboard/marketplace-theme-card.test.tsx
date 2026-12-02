import { describe, expect, it } from "vitest";
import { marketplacePriceLabel } from "./marketplace-theme-card";

describe("marketplace price labels", () => {
  it("calls a zero price Free, and formats a paid amount with the currency's own exponent", () => {
    expect(marketplacePriceLabel(0, "USD")).toBe("Free");
    expect(marketplacePriceLabel(4900, "USD")).toBe("$49.00");
  });
});
