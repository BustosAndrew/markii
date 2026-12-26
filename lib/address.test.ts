import { describe, expect, it } from "vitest";
import { addressLines, canDeliverTo, countries, normalizeAddress, regionCode, regionsOf } from "./address";

const ada = {
  name: " Ada Lovelace ",
  line1: "1 Test St",
  line2: "",
  city: "Denver",
  province: "colorado",
  postalCode: "80202",
  country: "us",
  phone: "",
};

describe("addresses", () => {
  it("reads one state from however it was typed", () => {
    for (const typed of ["CA", "ca", "California", " california "]) expect(regionCode("US", typed)).toBe("CA");
    expect(regionCode("CA", "Québec")).toBe("QC");
    // No list for the country: what was typed, so a merchant's own spelling can still match.
    expect(regionCode("FR", "Bretagne")).toBe("BRETAGNE");
    expect(regionCode("US", "  ")).toBeNull();
    expect(regionsOf("FR")).toEqual([]);
  });

  it("stores codes, and leaves blanks out", () => {
    expect(normalizeAddress(ada)).toEqual({
      name: "Ada Lovelace", line1: "1 Test St", line2: null, city: "Denver", province: "CO",
      postalCode: "80202", country: "US", phone: null,
    });
    // Never upper-cased where it is only text on a label.
    expect(normalizeAddress({ ...ada, country: "fr", province: "Bretagne" }).province).toBe("Bretagne");
  });

  it("needs a name, a street, a city and a country before a parcel can go", () => {
    expect(canDeliverTo(normalizeAddress(ada))).toBe(true);
    expect(canDeliverTo({ ...ada, name: null })).toBe(false);
    expect(canDeliverTo({ ...ada, line1: " " })).toBe(false);
    expect(canDeliverTo(null)).toBe(false);
  });

  it("writes one out as it goes on a parcel", () => {
    expect(addressLines({ ...normalizeAddress(ada), phone: "+1 303 555 0100" })).toEqual([
      "Ada Lovelace", "1 Test St", "Denver, CO 80202", "United States", "+1 303 555 0100",
    ]);
  });

  it("names every country in the shopper's language, once each", () => {
    const fr = countries("fr");
    expect(fr.find((c) => c.code === "DE")?.name).toBe("Allemagne");
    expect(new Set(fr.map((c) => c.code)).size).toBe(249);
  });
});
