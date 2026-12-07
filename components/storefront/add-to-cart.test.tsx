import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The variant picker in a translated storefront (D55). Option names and values
 * are shown in the shopper's language and **matched in the store's own** —
 * if a translated label ever leaked into the value, the picker would find no
 * variant (no sale) or, with labels shuffled, the wrong one (a wrong sale).
 */

const { ensureCart } = vi.hoisted(() => ({ ensureCart: vi.fn(async () => ({})) }));
vi.mock("@/lib/api/storefront-cart", () => ({ ensureCart }));

const { AddToCart } = await import("./add-to-cart");

afterEach(() => {
  cleanup();
  ensureCart.mockClear();
});

const variants = [
  { id: 11, title: "Navy", optionValues: { Color: "Navy" }, priceMinor: 2000, available: 3 },
  { id: 12, title: "Red", optionValues: { Color: "Red" }, priceMinor: 2500, available: 3 },
];

describe("variant picker labels", () => {
  it("shows translated labels and adds the variant the shopper picked", async () => {
    render(
      <AddToCart
        productId={1}
        currency="USD"
        basePriceMinor={2000}
        cartHref="/fr/cart"
        options={[{ name: "Color", position: 0, values: ["Navy", "Red"], label: "Couleur", valueLabels: ["Marine", "Rouge"] }]}
        variants={variants}
      />,
    );
    expect(screen.getByLabelText("Couleur")).toBeTruthy();
    const select = screen.getByLabelText("Couleur") as HTMLSelectElement;
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ["Navy", "Marine"],
      ["Red", "Rouge"],
    ]);

    fireEvent.change(select, { target: { value: "Red" } });
    expect(screen.getByText("$25.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(ensureCart).toHaveBeenCalledWith({ productId: 1, variantId: 12, quantity: 1 }));
  });

  it("prints the price in the page's language, as the product page does", () => {
    render(
      <AddToCart
        productId={1}
        currency="EUR"
        basePriceMinor={2000}
        cartHref="/fr/cart"
        locale="fr"
        options={[{ name: "Color", position: 0, values: ["Navy", "Red"] }]}
        variants={variants}
      />,
    );
    expect(screen.getByText(/^20,00\s€$/u)).toBeTruthy();
  });

  it("shows the original when nothing is translated", () => {
    render(
      <AddToCart
        productId={1}
        currency="USD"
        basePriceMinor={2000}
        cartHref="/cart"
        options={[{ name: "Color", position: 0, values: ["Navy", "Red"] }]}
        variants={variants}
      />,
    );
    const select = screen.getByLabelText("Color") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Navy", "Red"]);
  });
});
