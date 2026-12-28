import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorefrontCart } from "@/lib/api/storefront-cart";
import { ApiClientError } from "@/lib/api/types";

/**
 * What the shopper is told once money has, or need not have, changed hands (D96):
 * a card taken while the order could not be confirmed must never be charged
 * again, and a free order must not ask for a card at all.
 */
const { getCart, createCheckoutSession, completeCheckoutSession, confirmPayment } = vi.hoisted(() => ({
  getCart: vi.fn(),
  createCheckoutSession: vi.fn(),
  completeCheckoutSession: vi.fn(),
  confirmPayment: vi.fn(),
}));

vi.mock("@/lib/api/storefront-cart", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/storefront-cart")>()),
  getCart,
  createCheckoutSession,
  completeCheckoutSession,
  ensureCart: vi.fn(async () => undefined),
  patchCart: vi.fn(async () => undefined),
  readCartToken: () => "test-cart-token",
  writeCartToken: vi.fn(),
  clearCartToken: vi.fn(),
}));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: vi.fn(async () => null) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: () => <div>card form</div>,
  useStripe: () => ({ confirmPayment }),
  useElements: () => ({}),
}));

const { CartCheckout } = await import("./cart-checkout");

const cartOf = (totalMinor: number) =>
  ({
    token: "test-cart-token",
    status: "open",
    customerId: null,
    email: "ada@example.com",
    discountCodes: [],
    shippingAddress: null,
    shippingRateId: null,
    currency: "USD",
    lines: [{ id: 1, productId: 1, variantId: null, title: "Ebook", quantity: 1, unitPriceMinor: 1000, lineTotalMinor: 1000 }],
    subtotalMinor: 1000,
    discount: { amountMinor: 1000 - totalMinor, state: totalMinor === 1000 ? "none" : "calculated" },
    tax: { amountMinor: 0, state: "none", breakdown: [] },
    shipping: { amountMinor: 0, state: "none" },
    shippingRates: [],
    shippingState: "not_required",
    discounts: [],
    rejectedCodes: [],
    totalMinor,
    totalState: "final",
    issues: [],
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    updatedAt: new Date().toISOString(),
  }) as unknown as StorefrontCart;

async function renderCart(totalMinor: number, stripe: boolean) {
  getCart.mockResolvedValue(cartOf(totalMinor));
  render(<CartCheckout homeHref="/" accountHref="/account" rails={{ stripe, x402: false }} />);
  await waitFor(() => expect(screen.getByText("Subtotal")).toBeTruthy());
}

async function openCard() {
  await renderCart(1000, true);
  createCheckoutSession.mockResolvedValue({
    id: "cs_1",
    payment: { clientSecret: "pi_1_secret", publishableKey: "pk_test_1", accountId: "acct_1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
  await screen.findByText("card form");
}

const refusal = new ApiClientError(409, "CONFLICT", "This checkout already failed");

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe("a card payment whose order is not confirmed", () => {
  it("says it went through, and asks again without paying again", async () => {
    await openCard();
    confirmPayment.mockResolvedValue({ paymentIntent: { id: "pi_1", status: "succeeded" } });
    completeCheckoutSession.mockRejectedValueOnce(refusal).mockResolvedValueOnce({ ok: true, orderId: 979, orderNumber: 7 });

    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    expect(await screen.findByText(/Your payment went through/)).toBeTruthy();
    expect(screen.queryByText(/already failed/)).toBeNull();
    expect(screen.queryByText("card form")).toBeNull();
    expect((screen.getByRole("button", { name: "Change cart" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.getByText(/7/)).toBeTruthy());
    expect(confirmPayment).toHaveBeenCalledTimes(1);
  });

  it("does not say so of a bank debit that is still on its way", async () => {
    await openCard();
    confirmPayment.mockResolvedValue({ paymentIntent: { id: "pi_1", status: "processing" } });
    completeCheckoutSession.mockRejectedValue(new ApiClientError(409, "CONFLICT", "This payment has not completed"));
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    expect(await screen.findByText("This payment has not completed")).toBeTruthy();
    expect(screen.queryByText(/went through/)).toBeNull();
  });

  it("lets a declined card be tried again", async () => {
    await openCard();
    confirmPayment.mockResolvedValue({ error: { message: "Your card was declined." } });
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    expect(await screen.findByText("Your card was declined.")).toBeTruthy();
    expect(screen.getByText("card form")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay now" })).toBeTruthy();
  });
});

describe("a discount this shopper has used already", () => {
  it("shows the new total and why, and charges nothing until asked again", async () => {
    await renderCart(900, true);
    const refused = "You have already used this discount";
    createCheckoutSession.mockRejectedValue(new ApiClientError(409, "CONFLICT", refused));
    getCart.mockResolvedValue({
      ...cartOf(1000),
      discountCodes: ["ONCE"],
      rejectedCodes: [{ code: "ONCE", reason: { code: "customer_limit_reached", message: "Used the maximum number of times" } }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByText(refused)).toBeTruthy();
    expect(await screen.findByText("Used the maximum number of times")).toBeTruthy();
    expect(screen.queryByText("$9.00")).toBeNull();
    expect(screen.queryByText("card form")).toBeNull();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeTruthy();
  });
});

describe("a checkout that is not what the page showed", () => {
  it("does not ask for a card when it costs more", async () => {
    await renderCart(900, true);
    getCart.mockResolvedValue(cartOf(1000));
    createCheckoutSession.mockResolvedValue({ id: "cs_1", totalMinor: 1000, payment: { clientSecret: "s", publishableKey: "pk" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByText("Your total has changed. Check it before you pay.")).toBeTruthy();
    expect(screen.queryByText("card form")).toBeNull();

    // Agreed to: the page and the checkout now say the same.
    await waitFor(() => expect(screen.queryByText("$9.00")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByText("card form")).toBeTruthy();
  });

  it("says plainly that a newer checkout replaced it", async () => {
    await openCard();
    confirmPayment.mockResolvedValue({ error: { message: "This PaymentIntent's status is canceled", payment_intent: { status: "canceled" } } });
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    expect(await screen.findByText(/You opened a newer checkout/)).toBeTruthy();
    expect(screen.queryByText(/PaymentIntent/)).toBeNull();
  });
});

describe("a cart with nothing to pay", () => {
  it("places the order without a card, on a store that takes no payments", async () => {
    await renderCart(0, false);
    expect(screen.getByText("There is nothing to pay.")).toBeTruthy();
    expect(screen.queryByText(/cannot take payment/)).toBeNull();
    createCheckoutSession.mockResolvedValue({ id: "cs_1", payment: {}, orderId: 989, orderNumber: 8 });
    fireEvent.click(screen.getByRole("button", { name: "Place order" }));
    await waitFor(() => expect(screen.getByText(/8/)).toBeTruthy());
    expect(completeCheckoutSession).not.toHaveBeenCalled();
  });
});
