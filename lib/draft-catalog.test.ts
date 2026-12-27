import { describe, expect, it } from "vitest";
import { categorySlugOf, newProductSlug, withCategories, withImported } from "./draft-catalog";

describe("the create-a-website draft (D125)", () => {
  it("keeps categories apart whose names leave no address", () => {
    const list = withCategories([{ name: "Tea", slug: "tea" }], ["衣類", "雑貨", "tea", "衣類"]);
    expect(list).toEqual([
      { name: "Tea", slug: "tea" },
      { name: "衣類", slug: "category" },
      { name: "雑貨", slug: "category-2" },
    ]);
    expect(categorySlugOf(list, "雑貨")).toBe("category-2");
    expect(categorySlugOf(list, "Hats")).toBeUndefined();
  });

  it("numbers different products and leaves the same one twice to be refused", () => {
    const list = withImported([{ name: "抹茶", slug: "product" }], [{ name: "緑茶", slug: "product" }, { name: "抹茶", slug: "product" }, { name: "Cup", slug: "cup" }]);
    expect(list.map((p) => p.slug)).toEqual(["product", "product-2", "product", "cup"]);
    expect(newProductSlug(list, "紅茶")).toBe("product-3");
    expect(newProductSlug(list, "Cup")).toBe("cup-2");
  });
});
