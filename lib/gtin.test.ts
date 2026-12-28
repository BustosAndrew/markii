import { describe, expect, it } from "vitest";
import { cleanGtin, isGtin, wholeProductGtin } from "./gtin";

describe("barcode numbers", () => {
  it("accepts real ones of each length", () => {
    for (const n of ["96385074", "036000291452", "4006381333931", "9780306406157", "10036000291459"]) expect(isGtin(n), n).toBe(true);
  });
  it("refuses a mistyped digit, a wrong length and anything but digits", () => {
    for (const n of ["4006381333932", "400638133393", "123", "", "40063813339ab"]) expect(isGtin(n), n).toBe(false);
  });
  it("reads one with the spaces and dashes it is printed with", () => {
    expect(cleanGtin("978-0-306-40615-7")).toBe("9780306406157");
  });
});

it("gives a product one barcode only when it is one item", () => {
  const ean = "4006381333931";
  expect(wholeProductGtin(ean, [])).toBe(ean);
  expect(wholeProductGtin(null, [{ barcode: "4006381-333931" }])).toBe(ean);
  // An option's barcode was never checked when it was typed.
  expect(wholeProductGtin(null, [{ barcode: "ABC-1" }])).toBeNull();
  expect(wholeProductGtin(ean, [{ barcode: ean }, { barcode: null }])).toBeNull();
  expect(wholeProductGtin(null, [])).toBeNull();
});
