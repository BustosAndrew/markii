import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { labelsFor } from "@markii/renderer/i18n";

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
  { id: 11, title: "Navy", optionValues: { Color: "Navy" }, priceMinor: 2000, available: 3, continueSelling: false },
  { id: 12, title: "Red", optionValues: { Color: "Red" }, priceMinor: 2500, available: 3, continueSelling: false },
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
    await waitFor(() => expect(ensureCart).toHaveBeenCalledWith({ productId: 1, variantId: 12, quantity: 1, addOnIds: [] }));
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

/**
 * Stock and the merchant's inventory policy. The cart accepts a `continue`
 * variant at any stock level, so a picker that called it "out of stock" and
 * disabled the button refused a sale the store would have taken.
 */
describe("variant stock", () => {
  const one = (v: { available: number; continueSelling: boolean }) => (
    <AddToCart
      productId={1}
      currency="USD"
      basePriceMinor={2000}
      cartHref="/cart"
      options={[{ name: "Color", position: 0, values: ["Navy"] }]}
      variants={[{ id: 11, title: "Navy", optionValues: { Color: "Navy" }, priceMinor: 2000, ...v }]}
    />
  );

  it("sells a variant the merchant sells past zero, and claims nothing about its stock", async () => {
    render(one({ available: 0, continueSelling: true }));
    expect(screen.queryByText("Out of stock")).toBeNull();
    const button = screen.getByRole("button", { name: "Add to cart" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(ensureCart).toHaveBeenCalledWith({ productId: 1, variantId: 11, quantity: 1, addOnIds: [] }));
  });

  it("still counts real stock on such a variant", () => {
    render(one({ available: 4, continueSelling: true }));
    expect(screen.getByText("4 in stock")).toBeTruthy();
  });

  it("stops a variant that stops at zero", () => {
    render(one({ available: 0, continueSelling: false }));
    expect(screen.getByText("Out of stock")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add to cart" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("names the cart link in the page's language", () => {
    render(
      <AddToCart
        productId={1}
        currency="USD"
        basePriceMinor={2000}
        cartHref="/fr/cart"
        options={[]}
        variants={[]}
        labels={{ ...labelsFor("fr").product }}
      />,
    );
    expect(screen.getByRole("link", { name: "Voir le panier" })).toBeTruthy();
  });
});

describe("optional add-ons", () => {
  const addOns = [
    { productId: 40, name: "Gift wrap", priceMinor: 500 },
    { productId: 41, name: "Card", priceMinor: 300 },
  ];

  it("offers each with its price, and sends only the ticked ones", async () => {
    render(
      <AddToCart productId={1} currency="USD" basePriceMinor={2000} cartHref="/cart" options={[]} variants={[]} optionalAddOns={addOns} />,
    );
    const wrap = screen.getByLabelText("Add Gift wrap (+$5.00)") as HTMLInputElement;
    expect(wrap.checked).toBe(false);
    expect(screen.getByLabelText("Add Card (+$3.00)")).toBeTruthy();

    fireEvent.click(wrap);
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    await waitFor(() =>
      expect(ensureCart).toHaveBeenCalledWith({ productId: 1, variantId: null, quantity: 1, addOnIds: [40] }),
    );
  });

  it("sends the option picked of each add-on that comes in several, required ones unasked", async () => {
    const size = (id: number, title: string, priceMinor: number, sellable = true) => ({ id, title, priceMinor, sellable });
    render(
      <AddToCart
        productId={2}
        currency="USD"
        basePriceMinor={2000}
        cartHref="/cart"
        options={[]}
        variants={[]}
        requiredAddOns={[{ productId: 50, name: "Mug", variants: [size(501, "S", 500, false), size(502, "L", 900)] }]}
        optionalAddOns={[{ productId: 60, name: "Cap", priceMinor: 700, variants: [size(601, "Red", 700), size(602, "Blue", 800)] }]}
      />,
    );
    // Starts on the first that can be bought, not on a sold-out one.
    expect((screen.getByLabelText("Mug") as HTMLSelectElement).value).toBe("502");
    // Nothing to pick for an add-on that is not ticked.
    expect(screen.queryByLabelText("Cap")).toBeNull();
    fireEvent.click(screen.getByLabelText("Add Cap (+$7.00)"));
    fireEvent.change(screen.getByLabelText("Cap"), { target: { value: "602" } });
    expect(screen.getByLabelText("Add Cap (+$8.00)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    await waitFor(() =>
      expect(ensureCart).toHaveBeenCalledWith({
        productId: 2, variantId: null, quantity: 1, addOnIds: [60], addOnVariantIds: [502, 602],
      }),
    );
  });

  it("words the choice in the page's language", () => {
    render(
      <AddToCart
        productId={1}
        currency="EUR"
        basePriceMinor={2000}
        cartHref="/fr/cart"
        locale="fr"
        options={[]}
        variants={[]}
        optionalAddOns={[{ productId: 40, name: "Papier cadeau", priceMinor: 500 }]}
        labels={{ ...labelsFor("fr").product }}
      />,
    );
    expect(screen.getByText(/Ajouter Papier cadeau/)).toBeTruthy();
  });
});

describe("stock the merchant does not count, or does not show", () => {
  const picker = (v: { available: number | null; inStock: boolean }) =>
    render(
      <AddToCart
        productId={1}
        currency="USD"
        basePriceMinor={2000}
        cartHref="/cart"
        options={[{ name: "Color", position: 0, values: ["Navy"] }]}
        variants={[{ ...variants[0], ...v }]}
      />,
    );
  const button = () => screen.getByRole<HTMLButtonElement>("button");

  it("can be bought and says nothing about stock", () => {
    picker({ available: null, inStock: true });
    expect(button().disabled).toBe(false);
    expect(screen.queryByText(/stock/i)).toBeNull();
  });

  it("still says sold out, and cannot be bought", () => {
    picker({ available: 0, inStock: false });
    expect(button().disabled).toBe(true);
    expect(screen.getByText("Out of stock")).toBeTruthy();
  });
});

/** A required add-on in another currency (D128): the reason, and nothing to press. */
it("shows why it cannot be bought in place of the button", () => {
  render(<AddToCart productId={2} currency="USD" basePriceMinor={2000} cartHref="/cart" options={[]} variants={[]} blocked="Not right now." />);
  expect(screen.getByText("Not right now.")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

describe("a link to one variant, and a sale", () => {
  const options = [{ name: "Color", position: 0, values: ["Navy", "Red"] }];
  const show = (props: object) =>
    render(<AddToCart productId={1} currency="USD" basePriceMinor={2000} cartHref="/cart" options={options} variants={variants} {...props} />);
  const chosen = () => (screen.getByLabelText("Color") as HTMLSelectElement).value;

  it("opens on the variant asked for, and on the first when it is no longer sold", () => {
    show({ initialVariantId: 12 });
    expect(chosen()).toBe("Red");
    expect(screen.getByText("$25.00")).toBeTruthy();
    cleanup();
    show({ initialVariantId: 99 });
    expect(chosen()).toBe("Navy");
  });

  it("shows the regular price crossed out only for the variant that is on sale", () => {
    show({ variants: [{ ...variants[0], compareAtMinor: 3000 }, variants[1]], baseCompareAtMinor: 9900 });
    expect(screen.getByText("$30.00").tagName).toBe("S");
    fireEvent.change(screen.getByLabelText("Color"), { target: { value: "Red" } });
    expect(document.querySelector("s")).toBeNull();
    cleanup();
    show({ options: [], variants: [], baseCompareAtMinor: 2400, labels: labelsFor("fr").product });
    expect(document.querySelector(".sf-price")!.textContent).toBe("$20.00 Prix habituel $24.00");
  });
});
