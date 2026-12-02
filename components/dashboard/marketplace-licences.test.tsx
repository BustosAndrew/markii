import { describe, expect, it } from "vitest";
import { licenceLabel, licenceOptionLabel } from "./marketplace-theme-actions";
import { parseTiers } from "./theme-listing-form";

describe("marketplace licence tiers", () => {
  it("labels a tier by its store count, blank or null meaning all stores", () => {
    expect(licenceLabel(1)).toBe("1 store");
    expect(licenceLabel(5)).toBe("Up to 5 stores");
    expect(licenceLabel(null)).toBe("All your stores");
    expect(licenceOptionLabel({ stores: null, priceMinor: 19900 }, "USD")).toBe("All your stores — $199.00");
    expect(licenceOptionLabel({ stores: 1, priceMinor: 1500 }, "JPY")).toBe("1 store — ¥1,500");
  });

  it("parses the designer's rows in the currency's own minor unit", () => {
    expect(
      parseTiers(
        [
          { stores: "1", price: "49" },
          { stores: "", price: "199.50" },
        ],
        "USD",
      ),
    ).toEqual([
      { stores: 1, priceMinor: 4900 },
      { stores: null, priceMinor: 19950 },
    ]);
    expect(parseTiers([{ stores: "3", price: "1500" }], "JPY")).toEqual([{ stores: 3, priceMinor: 1500 }]);
  });

  it("refuses a tier with no price or an impossible store count rather than sending it", () => {
    expect(typeof parseTiers([{ stores: "1", price: "" }], "USD")).toBe("string");
    expect(typeof parseTiers([{ stores: "1", price: "0" }], "USD")).toBe("string");
    expect(typeof parseTiers([{ stores: "0", price: "10" }], "USD")).toBe("string");
    expect(typeof parseTiers([{ stores: "2.5", price: "10" }], "USD")).toBe("string");
  });
});
