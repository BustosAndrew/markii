import { describe, expect, it } from "vitest";
import { marketplacePriceLabel } from "./marketplace-theme-card";

describe("marketplace price labels", () => {
  it("calls a zero price Free, and formats a paid amount with the currency's own exponent", () => {
    expect(marketplacePriceLabel(0, "USD")).toBe("Free");
    expect(marketplacePriceLabel(4900, "USD")).toBe("$49.00");
    expect(marketplacePriceLabel(1500, "JPY")).toBe("¥1,500");
  });

  it("reads the lowest tier as a starting price when the designer offers several", () => {
    expect(marketplacePriceLabel(4900, "USD", 3)).toBe("From $49.00");
    expect(marketplacePriceLabel(0, "USD", 1)).toBe("Free");
  });
});
