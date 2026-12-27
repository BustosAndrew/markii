import { describe, expect, it } from "vitest";
import { freeSlug, slugPart, slugSaysItAll, slugify } from "./slug";

describe("addresses made from names (D125)", () => {
  it.each([
    ["Blue Shirt", "blue-shirt"],
    ["  Tom's  50% off! ", "tom-s-50-off"],
    ["Crème brûlée", "creme-brulee"],
    ["Größe Ä", "grosse-a"],
    ["Smørrebrød & Łódź", "smorrebrod-lodz"],
    ["Đà Nẵng", "da-nang"],
    ["ＡＢＣ", "abc"],
    ["抹茶 Set", "set"],
    ["1984", "1984"],
  ])("%s is %s", (name, slug) => expect(slugify(name)).toBe(slug));

  it.each(["抹茶セット", "Чай", "قهوة", "차", "🎁", "!!!"])("%s leaves nothing, so the fallback is used", (name) => {
    expect(slugPart(name)).toBe("");
    expect(slugify(name, "product")).toBe("product");
  });

  it("knows when letters were lost", () => {
    for (const whole of ["Blue Shirt", "Crème", "Größe", "Tom's 50%", "🎁 Gifts"]) expect(slugSaysItAll(whole)).toBe(true);
    for (const lost of ["抹茶", "抹茶 Set", "Чай"]) expect(slugSaysItAll(lost)).toBe(false);
  });

  it("stays inside the limit, without a dash at the end", () => {
    expect(slugPart("a".repeat(200))).toHaveLength(120);
    expect(slugPart(`${"a".repeat(119)} b`)).toBe("a".repeat(119));
  });

  it("numbers one that is taken", () => {
    expect(freeSlug("tea", new Set())).toBe("tea");
    expect(freeSlug("tea", new Set(["tea", "tea-2"]))).toBe("tea-3");
    const long = "a".repeat(120);
    expect(freeSlug(long, new Set([long]))).toBe(`${"a".repeat(118)}-2`);
  });
});
