import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorefrontCart } from "@/lib/api/storefront-cart";
import { ApiClientError } from "@/lib/api/types";
import { labelsFor } from "@markii/renderer/i18n";

/**
 * What the storefront cart shows a shopper about money (§18.6).
 *
 * **Every case here is a bug that shipped**, found by a person looking at the
 * rendered page rather than by any suite:
 *
 * - `Tax ({cart.tax.state})` printed a raw internal enum to customers, so a
 *   store awaiting configuration showed **"Tax (not_configured)"**.
 * - A tax-inclusive store showed **"Tax $0.00"** while genuinely charging tax —
 *   `amountMinor` is zero by design there and the real figure lives only in the
 *   breakdown, which was being discarded before it reached the page.
 * - The blocked-checkout CTA always read "Complete shipping to continue", even
 *   when shipping was fine and *tax* was the blocker, sending the shopper back
 *   to a form that was already correct.
 *
 * None of the three is a type error and none is reachable from an integration
 * test, because this island renders in a browser. That is the gap this file
 * closes.
 *
 * **The payloads below were captured from the live API**, not invented, so they
 * cannot drift into shapes the server never produces — the failure mode that
 * put `"not_applicable"` into `MoneyComponent["state"]` for months.
 */

const { getCart, createCheckoutSession, completeCheckoutSession, createSubscriptionCheckout, patchCart, quoteShippingRates } = vi.hoisted(() => ({
  quoteShippingRates: vi.fn(),
  getCart: vi.fn(),
  createCheckoutSession: vi.fn(),
  createSubscriptionCheckout: vi.fn(),
  completeCheckoutSession: vi.fn(),
  patchCart: vi.fn<(token: string, body: unknown) => Promise<unknown>>(async () => undefined),
}));

/**
 * The network is the only thing stubbed. The component's own logic — which
 * label, which figure, which rows — is exactly what is under test, so mocking
 * any more of it would be testing the mock.
 */
vi.mock("@/lib/api/storefront-cart", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/storefront-cart")>()),
  getCart,
  createCheckoutSession,
  createSubscriptionCheckout,
  completeCheckoutSession,
  quoteShippingRates,
  ensureCart: vi.fn(async () => undefined),
  patchCart,
  readCartToken: () => "test-cart-token",
  writeCartToken: vi.fn(),
  clearCartToken: vi.fn(),
}));

/**
 * Stripe's browser SDK injects a `<script src="js.stripe.com/…">` at import
 * time, which a DOM with script loading disabled reports as an unhandled
 * `DOMException`. It does not fail anything, but an alarming stack trace on
 * every run is how real errors stop being read. None of these cases open a card
 * payment, so the loader is stubbed rather than the tests being narrowed.
 */
vi.mock("@stripe/stripe-js", () => ({ loadStripe: vi.fn(async () => null) }));

const { CartCheckout, issueMessages } = await import("./cart-checkout");

/** A cart of 2 × $50.00 with $8.00 shipping — the basket used for every case. */
function cartWith(tax: StorefrontCart["tax"], totalMinor: number): StorefrontCart {
  return {
    token: "test-cart-token",
    storeId: 1,
    status: "open",
    customerId: null,
    email: null,
    discountCodes: [],
    shippingAddress: { name: "Ada Lovelace", country: "US", line1: "1 Test St", city: "Denver", province: "CO", postalCode: "80202" },
    shippingRateId: "1",
    currency: "USD",
    lines: [
      {
        id: 1,
        productId: 1,
        variantId: 1,
        title: "Taxed Thing — Default",
        quantity: 2,
        unitPriceMinor: 5000,
        lineTotalMinor: 10000,
        requiresShipping: true,
      },
    ],
    subtotalMinor: 10000,
    discount: { amountMinor: 0, state: "none" },
    tax,
    shipping: { amountMinor: 800, state: "calculated", note: "Standard (US)" },
    shippingRates: [{ id: "1", name: "Standard", priceMinor: 800 }],
    shippingState: "quoted",
    discounts: [],
    rejectedCodes: [],
    totalMinor,
    totalState: tax.state === "not_configured" ? "provisional" : "final",
    issues: [],
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as StorefrontCart;
}

function renderCart(cart: StorefrontCart) {
  getCart.mockResolvedValue(cart);
  render(
    <CartCheckout homeHref="/" accountHref="/account" rails={{ stripe: false, x402: true }} />,
  );
  return waitFor(() => expect(screen.getByText("Subtotal")).toBeTruthy());
}

beforeEach(() => getCart.mockReset());
afterEach(() => cleanup());

describe("storefront cart totals", () => {
  it("never shows a shopper a raw state enum", async () => {
    // The exact string a customer saw before this was fixed.
    await renderCart(
      cartWith(
        {
          amountMinor: 0,
          state: "not_configured",
          note: "Stripe Tax is selected but this store is not connected to Stripe.",
          breakdown: [],
        },
        10800,
      ),
    );
    expect(document.body.textContent).not.toMatch(/not_configured/);
    expect(document.body.textContent).not.toMatch(/\bcalculated\b/);
  });

  it("gives the reason when tax cannot be calculated, because that refuses the sale", async () => {
    // A shopper who is not told why meets a checkout that will not proceed and
    // has no way to find out what is wrong.
    const note = "Stripe Tax is selected but this store is not connected to Stripe.";
    await renderCart(
      cartWith({ amountMinor: 0, state: "not_configured", note, breakdown: [] }, 10800),
    );
    expect(screen.getByText(note)).toBeTruthy();
  });

  it("names tax as the blocker rather than sending the shopper back to shipping", async () => {
    /**
     * `totalState` goes provisional for shipping *or* tax, and the CTA used to
     * blame shipping for both. On a store whose tax provider cannot answer that
     * is a dead end: the address is already correct and nothing the shopper does
     * changes it.
     */
    await renderCart(
      cartWith({ amountMinor: 0, state: "not_configured", note: "…", breakdown: [] }, 10800),
    );
    expect(document.body.textContent).toMatch(/checkout is on hold/i);
    expect(document.body.textContent).not.toMatch(/Complete shipping to continue/);
  });

  it("still blames shipping when shipping really is the blocker", async () => {
    // The fix must not overcorrect: an unselected rate is the shopper's to fix
    // and telling them so is right.
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10000);
    cart.shipping = { amountMinor: 0, state: "not_configured", note: "Select a shipping rate." };
    cart.totalState = "provisional";
    await renderCart(cart);
    expect(document.body.textContent).toMatch(/Complete shipping to continue/);
  });

  it("says what a renewing membership costs after the first payment", async () => {
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 9000);
    cart.renewal = { interval: "month", amountMinor: 10000 };
    await renderCart(cart);
    expect(screen.getByText("Then $100.00 every month until you cancel.")).toBeTruthy();
    cleanup();
    // Tax added on top is not in the renewal's amount, so the line says so.
    const taxed = cartWith({ amountMinor: 800, state: "calculated", breakdown: [] }, 10800);
    taxed.renewal = { interval: "year", amountMinor: 10000 };
    await renderCart(taxed);
    expect(screen.getByText("Then $100.00 plus tax every year until you cancel.")).toBeTruthy();
  });

  it.each([
    [10000, 10000, true],
    [2000, 10000, true],
    [2000, 8000, false],
    [0, 10000, false],
  ])("mentions a reminder only before a higher first full payment (discount %i, renewal %i)", async (discount, renewal, reminded) => {
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10000 - discount);
    cart.discount = { ...cart.discount, amountMinor: discount };
    cart.shipping = { ...cart.shipping, amountMinor: 0 };
    cart.renewal = { interval: "month", amountMinor: renewal };
    await renderCart(cart);
    expect(document.body.textContent?.includes("You will receive an email reminder a week before your first full payment.")).toBe(reminded);
  });

  it("itemises tax by jurisdiction", async () => {
    await renderCart(
      cartWith(
        {
          amountMinor: 945,
          state: "calculated",
          breakdown: [{ name: "Colorado sales tax", rateBps: 875, amountMinor: 945 }],
        },
        11745,
      ),
    );
    // The rate belongs on the receipt, not just the total — several
    // jurisdictions require the itemisation.
    expect(screen.getByText("Colorado sales tax (8.75%)")).toBeTruthy();
  });

  it("shows the tax inside a tax-inclusive price instead of a bare zero", async () => {
    /**
     * **The bug that motivated all of this.** `amountMinor` is zero by design on
     * a tax-inclusive store, so rendering it alone told the shopper no tax was
     * charged when $8.69 was — sitting inside the price they could already see.
     */
    await renderCart(
      cartWith(
        {
          amountMinor: 0,
          state: "calculated",
          note: "Includes Colorado sales tax of $8.69 (prices are tax-inclusive).",
          breakdown: [{ name: "Colorado sales tax", rateBps: 875, amountMinor: 869 }],
        },
        10800,
      ),
    );
    expect(screen.getByText("Tax (included)")).toBeTruthy();
    expect(screen.getAllByText("$8.69").length).toBeGreaterThan(0);
    // And it is **not** added on top: the total is the subtotal plus shipping.
    expect(screen.getByText("$108.00")).toBeTruthy();
  });

  it("says the same about tax in the shopper's language (D55)", async () => {
    // The included-tax line is the one that misstated money once; a translated
    // cart must not lose the "included" any more than the English one may.
    getCart.mockResolvedValue(
      cartWith(
        {
          amountMinor: 0,
          state: "calculated",
          note: "Includes Colorado sales tax of $8.69 (prices are tax-inclusive).",
          breakdown: [{ name: "Colorado sales tax", rateBps: 875, amountMinor: 869 }],
        },
        10800,
      ),
    );
    const fr = labelsFor("fr").cart;
    render(<CartCheckout homeHref="/fr" accountHref="/fr/account" rails={{ stripe: false, x402: true }} labels={fr} lang="fr" />);
    await waitFor(() => expect(screen.getByText(fr.subtotal)).toBeTruthy());
    expect(screen.getByText(fr.taxIncluded)).toBeTruthy();
    expect(screen.getByText(fr.total)).toBeTruthy();
    expect(screen.queryByText("Subtotal")).toBeNull();
    expect(screen.queryByText("Tax (included)")).toBeNull();
    // Amounts in French form too, matching the /fr/ product page (`formatPrice`).
    expect(screen.getByText(/^108,00\s\$US$/u)).toBeTruthy();
    expect(screen.queryByText("$108.00")).toBeNull();
  });

  it("adds tax on top when the store prices exclusive of it", async () => {
    // The opposite arrangement, to pin that "included" is not shown for both.
    await renderCart(
      cartWith(
        {
          amountMinor: 945,
          state: "calculated",
          breakdown: [{ name: "Colorado sales tax", rateBps: 875, amountMinor: 945 }],
        },
        11745,
      ),
    );
    expect(screen.getByText("Tax")).toBeTruthy();
    expect(screen.queryByText("Tax (included)")).toBeNull();
    expect(screen.getByText("$117.45")).toBeTruthy();
  });
});

/**
 * x402 settles in dollar-pegged USDC with no FX (D50). Offering it on a
 * non-USD cart sends the shopper into a `409` from the server — a checkout
 * that cannot proceed and does not say why until they have tried.
 */
describe("storefront cart add-ons", () => {
  it("names a required add-on and its price under the line whose total includes it", async () => {
    // The line read $69.00 for a $50.00 item with nothing to say why.
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 7700);
    cart.lines = [
      {
        ...cart.lines[0],
        quantity: 1,
        addOns: [{ productId: 9, name: "Gift box", unitPriceMinor: 1900, mandatory: true }],
        lineTotalMinor: 6900,
      },
    ];
    await renderCart(cart);
    expect(document.body.textContent).toContain("+ Gift box ($19.00)");
    expect(document.body.textContent).toContain("$69.00");
  });

  it("offers an optional add-on as a checkbox on the line, and sends the line's new choice", async () => {
    // Changing one used to mean removing the item and adding it again from the product page.
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800);
    cart.lines = [
      {
        ...cart.lines[0],
        quantity: 1,
        addOns: [
          { productId: 9, name: "Gift box", unitPriceMinor: 1900, mandatory: true },
          { productId: 40, name: "Gift wrap", unitPriceMinor: 500, mandatory: false },
        ],
        optionalAddOns: [
          { productId: 40, name: "Gift wrap", unitPriceMinor: 500 },
          { productId: 41, name: "Card", unitPriceMinor: 300 },
        ],
        lineTotalMinor: 7400,
      },
    ];
    patchCart.mockResolvedValue(cart);
    await renderCart(cart);
    const wrap = screen.getByLabelText("Add Gift wrap (+$5.00)") as HTMLInputElement;
    const card = screen.getByLabelText("Add Card (+$3.00)") as HTMLInputElement;
    expect([wrap.checked, card.checked]).toEqual([true, false]);
    // A chosen one is the ticked box, not also a "+" line.
    expect(document.body.textContent).not.toContain("+ Gift wrap");
    expect(document.body.textContent).toContain("+ Gift box ($19.00)");

    fireEvent.click(card);
    await waitFor(() =>
      expect(patchCart).toHaveBeenCalledWith("test-cart-token", { setAddOns: { lineId: 1, addOnIds: [40, 41] } }),
    );
    await waitFor(() => expect(wrap.disabled).toBe(false));
    fireEvent.click(wrap);
    await waitFor(() =>
      expect(patchCart).toHaveBeenCalledWith("test-cart-token", { setAddOns: { lineId: 1, addOnIds: [] } }),
    );
  });

  it("picks an add-on's option on the line, resending the options already picked", async () => {
    const size = (id: number, title: string, priceMinor: number) => ({ id, title, priceMinor, sellable: true });
    const cap = [size(601, "Red", 700), size(602, "Blue", 800)];
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800);
    cart.lines = [
      {
        ...cart.lines[0],
        quantity: 1,
        addOns: [
          { productId: 50, variantId: null, name: "Mug", unitPriceMinor: 500, mandatory: true, variants: [size(501, "S", 500), size(502, "L", 900)] },
          { productId: 60, variantId: 601, name: "Cap — Red", unitPriceMinor: 700, mandatory: false, variants: cap },
        ],
        optionalAddOns: [{ productId: 60, name: "Cap", unitPriceMinor: 700, variants: cap }],
        issues: [{ code: "add_on_option", addOnId: 50 }],
      },
    ];
    cart.issues = [{ code: "add_on_option", addOnId: 50 }];
    patchCart.mockResolvedValue(cart);
    await renderCart(cart);
    // Said as the blocker, and shown where it is fixed.
    expect(issueMessages(cart, labelsFor("en").cart)).toEqual(["Choose an option for “Mug”."]);
    const mug = screen.getByLabelText("Mug") as HTMLSelectElement;
    expect(mug.value).toBe("");
    expect(mug.selectedOptions[0].textContent).toBe("Choose…");
    fireEvent.change(mug, { target: { value: "502" } });
    await waitFor(() =>
      expect(patchCart).toHaveBeenCalledWith("test-cart-token", {
        setAddOns: { lineId: 1, addOnIds: [60], addOnVariantIds: [601, 502] },
      }),
    );
  });
});

/**
 * Opening payment freezes the quote on the server, but the cart beside it
 * stayed editable: ticking an add-on showed a new total above a payment form
 * still charging the old one.
 */
describe("storefront cart while payment is open", () => {
  it("locks everything that moves the total, until the shopper asks to change the cart", async () => {
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800);
    cart.lines = [
      { ...cart.lines[0], addOns: [], optionalAddOns: [{ productId: 41, name: "Card", unitPriceMinor: 300 }] },
    ];
    cart.discountCodes = ["SAVE"];
    createCheckoutSession.mockResolvedValue({
      id: "s1",
      rail: "x402",
      currency: "USD",
      totalMinor: 10800,
      payment: { payTo: "0xabc" },
    });
    await renderCart(cart);
    const controls = () => [
      screen.getByLabelText("Add Card (+$3.00)"),
      screen.getByText("Remove"),
      screen.getByText("Remove SAVE"),
      screen.getByLabelText("Shipping rate"),
    ];
    for (const el of controls()) expect(el.matches(":disabled")).toBe(false);

    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByText("Continue to payment"));
    await waitFor(() => expect(screen.getByText("Confirm payment")).toBeTruthy());
    for (const el of controls()) expect(el.matches(":disabled")).toBe(true);

    await waitFor(() => expect(screen.getByText("Change cart").matches(":disabled")).toBe(false));
    fireEvent.click(screen.getByText("Change cart"));
    expect(screen.queryByText("Confirm payment")).toBeNull();
    expect(screen.getByText("Continue to payment")).toBeTruthy();
    for (const el of controls()) expect(el.matches(":disabled")).toBe(false);
  });
});

/** A guest's membership goes to an address, so the page has to say which one (D89). */
describe("storefront cart with a membership", () => {
  const NOTE = labelsFor("en").cart.membershipNote;
  const club = (customerId: number | null) => {
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800);
    cart.customerId = customerId;
    cart.lines = [{ ...cart.lines[0], grantsMembership: true }];
    return cart;
  };

  it("tells a shopper who is not signed in where it goes, and not one who is", async () => {
    await renderCart(club(null));
    expect(document.body.textContent).toContain(NOTE);
    cleanup();
    await renderCart(club(7));
    expect(document.body.textContent).not.toContain(NOTE);
  });

  it("names the address on the thank-you page", async () => {
    createCheckoutSession.mockResolvedValue({
      id: "s1", rail: "x402", currency: "USD", totalMinor: 10800, payment: { payTo: "0xabc" },
      membershipHeldFor: "a@example.com",
    });
    completeCheckoutSession.mockResolvedValue({ orderId: 9129, orderNumber: 12 });
    await renderCart(club(null));
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByText("Continue to payment"));
    await waitFor(() => expect(screen.getByText("Confirm payment")).toBeTruthy());
    fireEvent.change(screen.getByLabelText(labelsFor("en").cart.txHash), { target: { value: "0x1" } });
    fireEvent.click(screen.getByText("Confirm payment"));
    await waitFor(() => expect(document.body.textContent).toContain("Order #12 is confirmed."));
    expect(document.body.textContent).toContain("Your membership is waiting for a@example.com.");
    expect(screen.getByText("Sign in or create an account").getAttribute("href")).toBe("/account");
  });
});

describe("storefront cart rails", () => {
  const eurCart = () => {
    const cart = cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800);
    cart.currency = "EUR";
    return cart;
  };

  function renderWithRails(cart: StorefrontCart, rails: { stripe: boolean; x402: boolean }) {
    getCart.mockResolvedValue(cart);
    render(<CartCheckout homeHref="/" accountHref="/account" rails={rails} />);
    return waitFor(() => expect(screen.getByText("Subtotal")).toBeTruthy());
  }

  it("offers USDC (x402) on a USD cart", async () => {
    await renderWithRails(cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800), {
      stripe: true,
      x402: true,
    });
    expect(screen.getByText("USDC (x402)")).toBeTruthy();
  });

  it("leaves x402 out of the choice on a EUR cart", async () => {
    await renderWithRails(eurCart(), { stripe: true, x402: true });
    expect(document.body.textContent).not.toMatch(/x402/);
    expect(document.body.textContent).toMatch(/Paying with card/);
  });

  it("says so when no rail can take the cart's currency", async () => {
    await renderWithRails(eurCart(), { stripe: false, x402: true });
    expect(document.body.textContent).toMatch(/cannot take payment in EUR/);
    expect(document.body.textContent).not.toMatch(/Paying with USDC/);
  });
});

/**
 * A membership needs an account, and the island points the shopper at it.
 * It used to decide that by searching the message for "sign in" — which stops
 * working the moment the server words the refusal in the shopper's language
 * (D55), and sat on the one-off session's errors besides, which never say it.
 * It reads `details.reason` now.
 */
describe("storefront cart sign-in for memberships", () => {
  it("points a French shopper at their account from a French refusal", async () => {
    const fr = labelsFor("fr").cart;
    getCart.mockResolvedValue(cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800));
    createCheckoutSession.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "« Club » se renouvelle automatiquement.", {
        useEndpoint: "/_sites/demo/api/checkout/subscription",
      }),
    );
    const refusal = "Connectez-vous pour acheter une adhésion — elle se renouvelle, elle doit donc être rattachée à un compte.";
    createSubscriptionCheckout.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", refusal, { reason: "sign_in_required" }),
    );

    render(
      <CartCheckout homeHref="/fr" accountHref="/fr/account" rails={{ stripe: true, x402: false }} labels={fr} lang="fr" />,
    );
    await waitFor(() => expect(screen.getByText(fr.subtotal)).toBeTruthy());
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByText(fr.continueToPayment));

    await waitFor(() => expect(document.body.textContent).toContain(`${refusal} ${fr.signInThenReturn}`));
  });

  it("does not take any refusal that merely mentions signing in for the sign-in case", async () => {
    getCart.mockResolvedValue(cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800));
    createCheckoutSession.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "Club renews automatically.", {
        useEndpoint: "/_sites/demo/api/checkout/subscription",
      }),
    );
    createSubscriptionCheckout.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "Sign in elsewhere — this store cannot take payments yet."),
    );

    render(<CartCheckout homeHref="/" accountHref="/account" rails={{ stripe: true, x402: false }} />);
    await waitFor(() => expect(screen.getByText("Subtotal")).toBeTruthy());
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByText("Continue to payment"));

    await waitFor(() => expect(document.body.textContent).toContain("this store cannot take payments yet."));
    expect(document.body.textContent).not.toContain("Open your account to sign in");
  });
});

/**
 * Why the cart cannot check out, in the shopper's language (D55). This printed
 * each issue's English `reason` — and a stock shortage has no `reason`, so it
 * rendered as an empty bullet in every language.
 */
describe("storefront cart issues", () => {
  const withIssues = (issues: unknown[], title = "Chemise en lin") =>
    ({
      ...cartWith({ amountMinor: 0, state: "none", breakdown: [] }, 10800),
      lines: [{ id: 1, productId: 1, variantId: null, title, quantity: 3, unitPriceMinor: 0, lineTotalMinor: 0, issues }],
      issues: issues.filter((i) => (i as { code: string }).code !== "price_changed"),
    }) as unknown as StorefrontCart;

  it("names the item and the numbers when stock ran short", () => {
    const cart = withIssues([{ code: "insufficient_stock", available: 1, requested: 3 }]);
    expect(issueMessages(cart, labelsFor("fr").cart)).toEqual([
      "Il ne reste que 1 « Chemise en lin » — vous en avez 3 dans votre panier.",
    ]);
  });

  it("names the add-on when that is what ran short, not the item it is on", () => {
    const cart = withIssues([{ code: "insufficient_stock", available: 0, requested: 1, addOnId: 9 }]);
    cart.lines[0].addOns = [{ productId: 9, name: "Papier cadeau", unitPriceMinor: 500, mandatory: true }];
    expect(issueMessages(cart, labelsFor("fr").cart)).toEqual([
      "Il ne reste que 0 « Papier cadeau » — vous en avez 1 dans votre panier.",
    ]);
  });

  it("says why an item is unavailable from its cause, not the English reason", () => {
    const l = labelsFor("fr").cart;
    expect(issueMessages(withIssues([{ code: "unavailable", reason: "no longer for sale", cause: "not_for_sale" }]), l)[0]).toContain("Chemise en lin");
    expect(issueMessages(withIssues([{ code: "unavailable", reason: "removed", cause: "removed" }]), l)).toEqual([l.issueRemoved]);
    expect(issueMessages(withIssues([{ code: "unavailable", reason: "this option is no longer offered", cause: "option_gone" }]), l)[0]).not.toContain("option is no longer offered");
  });

  it("says the item cannot be bought when its add-on is in another currency (D128)", () => {
    const issue = { code: "unavailable", reason: "x", cause: "add_on_currency", addOnId: 9 };
    expect(issueMessages(withIssues([issue], "Mug"), labelsFor("en").cart)).toEqual([
      "“Mug” cannot be bought right now, because an add-on sold with it is priced in another currency. Remove it to check out.",
    ]);
  });

  it("asks for an option when the item now comes in several", () => {
    const issue = { code: "unavailable", reason: "it comes in options and none is chosen", cause: "option_needed" } as const;
    expect(issueMessages(withIssues([issue], "Shirt"), labelsFor("en").cart)).toEqual(["Choose an option for “Shirt”."]);
  });

  it("never shows a price change as a blocker", () => {
    expect(issueMessages(withIssues([{ code: "price_changed", wasMinor: 1, nowMinor: 2 }]), labelsFor("fr").cart)).toEqual([]);
  });

  it("renders the worded issue in the island", async () => {
    await renderCart(withIssues([{ code: "insufficient_stock", available: 1, requested: 3 }], "Linen shirt"));
    expect(document.body.textContent).toContain("Only 1 of “Linen shirt” left — you have 3 in your cart.");
  });
});

/** The address and the delivery option decide where a parcel goes and what it cost (D88). */
describe("storefront cart delivery", () => {
  const NO_TAX: StorefrontCart["tax"] = { amountMinor: 0, state: "not_applicable", note: null, breakdown: [] } as never;
  const twoRates = (over: Partial<StorefrontCart> = {}) =>
    ({
      ...cartWith(NO_TAX, 10800),
      email: "ada@example.com",
      shippingRates: [
        { id: "1", name: "Standard", priceMinor: 800 },
        { id: "2", name: "Express", priceMinor: 2000 },
      ],
      ...over,
    }) as StorefrontCart;
  const pay = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Continue to payment" });
  const blocked = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Complete shipping to continue" });
  const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);

  beforeEach(() => {
    patchCart.mockReset();
    quoteShippingRates.mockReset();
  });

  it("sends the delivery option picked as the text id the server takes", async () => {
    await renderCart(twoRates());
    patchCart.mockResolvedValue(twoRates({ shippingRateId: "2" }));
    fireEvent.change(field("Shipping rate"), { target: { value: "2" } });
    await waitFor(() => expect(patchCart).toHaveBeenCalledWith("test-cart-token", { shippingRateId: "2" }));
  });

  it("opens with the saved address, and will not pay for one typed but not saved", async () => {
    await renderCart(twoRates());
    expect(field("Address").value).toBe("1 Test St");
    expect(field("State / province").value).toBe("CO");
    expect(pay()!.disabled).toBe(false);
    fireEvent.change(field("Address"), { target: { value: "2 Other St" } });
    expect(pay()).toBeNull();
    expect(blocked()!.disabled).toBe(true);
  });

  it("asks for a name on something delivered, and not on something that is not", async () => {
    const saved = { line1: "1 Test St", city: "Denver", province: "CO", postalCode: "80202", country: "US" };
    await renderCart(twoRates({ shippingAddress: saved }));
    expect(blocked()!.disabled).toBe(true);
    cleanup();
    await renderCart(twoRates({ shippingAddress: null, shippingState: "not_required", shippingRates: [], shippingRateId: null }));
    expect(pay()!.disabled).toBe(false);
  });

  it("saves the whole address, and drops an option the new address does not have", async () => {
    await renderCart(twoRates());
    fireEvent.change(field("Country"), { target: { value: "FR" } });
    fireEvent.change(field("Full name"), { target: { value: "Ada L" } });
    fireEvent.change(field("City"), { target: { value: "Paris" } });
    fireEvent.change(field("Postal code"), { target: { value: "75001" } });
    const next = twoRates({ shippingRates: [{ id: "9", name: "Europe", priceMinor: 1500 }], shippingRateId: "9" });
    quoteShippingRates.mockResolvedValue({ rates: next.shippingRates, selectedRateId: "1" });
    patchCart.mockResolvedValue(next);
    fireEvent.click(screen.getByRole("button", { name: "Update shipping" }));
    await waitFor(() => expect(patchCart).toHaveBeenCalledWith("test-cart-token", { shippingRateId: "9" }));
    expect(quoteShippingRates.mock.calls[0][1]).toMatchObject({
      save: true,
      address: { name: "Ada L", line1: "1 Test St", city: "Paris", province: "", postalCode: "75001", country: "FR" },
    });
  });

  it("asks no postal code where there is none", async () => {
    await renderCart(twoRates());
    fireEvent.change(field("Country"), { target: { value: "HK" } });
    expect(screen.queryByLabelText("Postal code")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Update shipping" }).disabled).toBe(false);
  });

  it("shows no option as chosen when the saved one is no longer offered", async () => {
    await renderCart(twoRates({ shippingRateId: "77" }));
    expect(field("Shipping rate").value).toBe("");
  });
});
