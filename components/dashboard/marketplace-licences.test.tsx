import { describe, expect, it } from "vitest";
import { validationIssueMessage } from "@/lib/api/conflict";
import { ApiClientError } from "@/lib/api/types";
import { licenceFullMessage, licenceLabel, licenceOptionLabel } from "./marketplace-theme-actions";
import { isStaleTerms } from "./marketplace-terms";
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

describe("marketplace refusal copy", () => {
  it("names how many stores a full licence covers", () => {
    const err = new ApiClientError(409, "CONFLICT", "full", {
      reason: "licence_full",
      licences: [{ purchaseId: 1, stores: 1, siteIds: [9] }],
    });
    expect(licenceFullMessage(err)).toBe("This licence covers 1 store — buy another to add this one.");
    const five = new ApiClientError(409, "CONFLICT", "full", {
      reason: "licence_full",
      licences: [{ purchaseId: 2, stores: 5, siteIds: [1, 2, 3, 4, 5] }],
    });
    expect(licenceFullMessage(five)).toBe("This licence covers 5 stores — buy another to add this one.");
  });

  it("lifts zod's issue text from a 400 instead of showing Invalid input", () => {
    const err = new ApiClientError(400, "VALIDATION_ERROR", "Invalid input", [
      { path: ["licenceOptions"], message: "Two options cover the same number of stores." },
    ]);
    expect(validationIssueMessage(err)).toBe("Two options cover the same number of stores.");
  });

  it("treats a stale acceptTerms 400 as terms that must be shown again", () => {
    const err = new ApiClientError(400, "VALIDATION_ERROR", "Invalid input", [
      { path: ["acceptTerms"], message: "Accept the current theme marketplace terms (version 2026-11-30)." },
    ]);
    expect(isStaleTerms(err)).toBe(true);
    expect(isStaleTerms(new ApiClientError(400, "VALIDATION_ERROR", "Invalid input", [{ path: ["name"], message: "Required" }]))).toBe(
      false,
    );
  });
});
