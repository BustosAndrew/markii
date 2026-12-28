import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorefrontCart } from "@/lib/api/storefront-cart";
import { ApiClientError } from "@/lib/api/types";
import { labelsFor } from "@markii/renderer/i18n";

/**
 * Paying on another page and coming back (D101). Stripe refused every such
 * method because it was given nowhere to return to. What matters after that: a
 * shopper who paid sees their order, and one who may have paid is never told
 * they were not charged.
 */

const api = vi.hoisted(() => ({
  getCart: vi.fn(),
  createCheckoutSession: vi.fn(),
  createSubscriptionCheckout: vi.fn(),
  completeCheckoutSession: vi.fn(),
  clearCartToken: vi.fn(),
  readCartToken: vi.fn((): string | null => "tok"),
}));
const confirmPayment = vi.hoisted(() => vi.fn());
const confirmSetup = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/storefront-cart", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/storefront-cart")>()),
  ...api,
  ensureCart: vi.fn(async () => undefined),
  writeCartToken: vi.fn(),
}));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: vi.fn(async () => null) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: () => <div>card form</div>,
  useStripe: () => ({ confirmPayment, confirmSetup }),
  useElements: () => ({}),
}));

const { CartCheckout } = await import("./cart-checkout");
const l = labelsFor("en").cart;

const cart = {
  token: "tok", storeId: 1, status: "open", customerId: null, email: "a@example.com", discountCodes: [],
  shippingAddress: null, shippingRateId: null, currency: "USD",
  lines: [{ id: 1, productId: 1, variantId: null, title: "Guide", quantity: 1, unitPriceMinor: 5000, lineTotalMinor: 5000, requiresShipping: false }],
  subtotalMinor: 5000, discount: { amountMinor: 0, state: "none" }, tax: { amountMinor: 0, state: "none", breakdown: [] },
  shipping: { amountMinor: 0, state: "none" }, shippingRates: [], shippingState: "not_required", discounts: [], rejectedCodes: [],
  totalMinor: 5000, totalState: "final", issues: [], expiresAt: "", updatedAt: "",
} as unknown as StorefrontCart;

const at = (path: string) => window.history.replaceState({}, "", path);
const back = (status: string, checkout = "s1") =>
  at(`/fr/cart?checkout=${checkout}&payment_intent=pi_1&payment_intent_client_secret=pi_1_secret&redirect_status=${status}`);
const show = () => render(<CartCheckout homeHref="/" accountHref="/account" rails={{ stripe: true, x402: false }} />);
const text = () => document.body.textContent ?? "";
const refused = (paymentStatus?: string) =>
  new ApiClientError(409, "CONFLICT", "English from the server", paymentStatus ? { paymentStatus } : undefined);

beforeEach(() => {
  for (const f of [...Object.values(api), confirmPayment, confirmSetup]) f.mockReset();
  api.readCartToken.mockReturnValue("tok");
  api.getCart.mockResolvedValue(cart);
});
afterEach(() => {
  cleanup();
  at("/");
});

describe("leaving to pay", () => {
  async function openPayment() {
    show();
    fireEvent.click(await screen.findByText(l.continueToPayment));
    await screen.findByText("card form");
  }

  it("tells Stripe to come back to this page, language included and nothing else carried", async () => {
    at("/fr/cart?recover=old");
    api.createCheckoutSession.mockResolvedValue({
      id: "s1", rail: "stripe", currency: "USD", totalMinor: 5000, orderId: null,
      payment: { clientSecret: "x", publishableKey: "pk_test_1", accountId: "acct_1" },
    });
    confirmPayment.mockReturnValue(new Promise(() => {}));
    await openPayment();
    fireEvent.click(screen.getByText(l.payNow));
    await waitFor(() => expect(confirmPayment).toHaveBeenCalled());
    expect(confirmPayment.mock.calls[0][0]).toMatchObject({
      redirect: "if_required",
      confirmParams: { return_url: `${window.location.origin}/fr/cart?checkout=s1` },
    });
  });

  it("does the same for a membership, which has no checkout of its own", async () => {
    at("/cart");
    api.createCheckoutSession.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "renews", { useEndpoint: "/_sites/demo/api/checkout/subscription" }),
    );
    api.createSubscriptionCheckout.mockResolvedValue({ clientSecret: "x", publishableKey: "pk_test_1", stripeAccount: "acct_1" });
    confirmPayment.mockReturnValue(new Promise(() => {}));
    await openPayment();
    fireEvent.click(screen.getByText(l.subscribe));
    await waitFor(() => expect(confirmPayment).toHaveBeenCalled());
    expect(confirmPayment.mock.calls[0][0].confirmParams.return_url).toBe(`${window.location.origin}/cart?checkout=membership`);
  });
});

describe("a membership that starts free (D114)", () => {
  const free = { ...cart, discount: { amountMinor: 5000, state: "calculated" }, totalMinor: 0, renewal: { interval: "month", amountMinor: 5000 } } as unknown as StorefrontCart;
  const asked = { saveCard: true, clientSecret: "seti_1_secret", publishableKey: "pk_test_1", stripeAccount: "acct_1", note: "for agents" };
  async function openCardForm() {
    api.getCart.mockResolvedValue(free);
    api.createCheckoutSession.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "renews", { useEndpoint: "/_sites/demo/api/checkout/subscription" }),
    );
    show();
    fireEvent.click(await screen.findByText(l.continueToPayment));
    await screen.findByText("card form");
  }

  it("says what comes after, saves a card without charging it, then starts the membership", async () => {
    api.createSubscriptionCheckout.mockResolvedValueOnce(asked).mockResolvedValueOnce({ saveCard: false, clientSecret: null });
    confirmSetup.mockResolvedValue({ setupIntent: { id: "seti_1", status: "succeeded" } });
    await openCardForm();
    expect(text()).toContain("Then $50.00 every month until you cancel. Nothing is charged today.");
    expect(text()).not.toContain("for agents");
    fireEvent.click(screen.getByText(l.subscribe));
    await screen.findByText(l.freeStartConfirming);
    expect(api.createSubscriptionCheckout.mock.calls[1][0]).toEqual({ cartToken: "tok", email: "a@example.com", setupIntentId: "seti_1" });
    expect(confirmPayment).not.toHaveBeenCalled();
    expect(text()).not.toContain(l.subscriptionConfirming);
  });

  it("never claims it started when it did not, and does not ask for the card again", async () => {
    api.createSubscriptionCheckout.mockResolvedValueOnce(asked).mockRejectedValueOnce(new Error("No answer")).mockResolvedValueOnce({ saveCard: false });
    confirmSetup.mockResolvedValue({ setupIntent: { id: "seti_1", status: "succeeded" } });
    await openCardForm();
    fireEvent.click(screen.getByText(l.subscribe));
    await screen.findByText("No answer");
    expect(text()).not.toContain(l.subscriptionStarted);
    expect(api.clearCartToken).not.toHaveBeenCalled();
    // Nothing was taken, so they may still go back and change the cart.
    expect((screen.getByText(l.changeCart) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText(l.subscribe));
    await screen.findByText(l.subscriptionStarted);
    expect(confirmSetup).toHaveBeenCalledTimes(1);
  });

  it("shows the price instead of a card form when it is not free after all", async () => {
    api.getCart.mockResolvedValue(free);
    api.createCheckoutSession.mockRejectedValue(
      new ApiClientError(409, "CONFLICT", "renews", { useEndpoint: "/_sites/demo/api/checkout/subscription" }),
    );
    api.createSubscriptionCheckout.mockResolvedValue({ ...asked, saveCard: false, clientSecret: "pi_1_secret" });
    show();
    fireEvent.click(await screen.findByText(l.continueToPayment));
    await screen.findByText(l.totalChanged);
    expect(text()).not.toContain("card form");
  });
});

describe("coming back", () => {
  it("shows the order, where its membership waits, and cleans the address", async () => {
    back("succeeded");
    api.completeCheckoutSession.mockResolvedValue({ ok: true, orderId: 9779, orderNumber: 77, membershipHeldFor: "a@example.com" });
    // The cart that was paid for no longer opens.
    api.getCart.mockRejectedValue(refused());
    show();
    await screen.findByText("Order #77 is confirmed.");
    expect(api.completeCheckoutSession).toHaveBeenCalledWith("s1", { paymentReference: "pi_1" });
    expect(text()).toContain("waiting for a@example.com");
    await waitFor(() => expect(api.clearCartToken).toHaveBeenCalled());
    expect(window.location.search).toBe("");
    expect(window.location.pathname).toBe("/fr/cart");
  });

  it("keeps a different cart held by the browser the payment app returned to", async () => {
    back("succeeded");
    api.completeCheckoutSession.mockResolvedValue({ ok: true, orderId: 9779, orderNumber: 77 });
    show();
    await screen.findByText("Order #77 is confirmed.");
    await waitFor(() => expect(api.getCart).toHaveBeenCalled());
    expect(api.clearCartToken).not.toHaveBeenCalled();
  });

  it("gives the cart back, and says nothing was charged, when Stripe says it was not paid", async () => {
    // Even if the address claims otherwise.
    back("succeeded");
    api.completeCheckoutSession.mockRejectedValue(refused("requires_payment_method"));
    show();
    await screen.findByText(l.continueToPayment);
    expect(text()).toContain(l.paymentNotTaken);
    expect(text()).not.toContain("English from the server");
    expect(api.clearCartToken).not.toHaveBeenCalled();
  });

  it("says so even where the browser holds no cart", async () => {
    back("failed");
    api.readCartToken.mockReturnValue(null);
    api.completeCheckoutSession.mockRejectedValue(refused("requires_payment_method"));
    show();
    await screen.findByText(l.empty);
    expect(text()).toContain(l.paymentNotTaken);
  });

  it.each([
    ["processing", "succeeded"],
    ["processing", "failed"],
    ["requires_action", "succeeded"],
    ["requires_action", "pending"],
  ])("asks the shopper to wait while Stripe says %s and the address says %s", async (stripeSays, address) => {
    back(address);
    api.completeCheckoutSession.mockRejectedValue(refused(stripeSays));
    show();
    await screen.findByText(l.paymentProcessing);
    // Nothing on the page can start a second payment.
    expect(screen.queryByText(l.continueToPayment)).toBeNull();
    expect(text()).not.toContain(l.paymentNotTaken);
  });

  it("asks again when the server could not say, and never offers to pay twice", async () => {
    back("succeeded");
    api.completeCheckoutSession.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    show();
    await screen.findByText(l.paidNotConfirmed);
    expect(screen.queryByText(l.continueToPayment)).toBeNull();

    api.completeCheckoutSession.mockResolvedValue({ ok: true, orderId: 9789, orderNumber: 78 });
    fireEvent.click(screen.getByText(l.checkAgain));
    await screen.findByText("Order #78 is confirmed.");
    expect(api.completeCheckoutSession).toHaveBeenLastCalledWith("s1", { paymentReference: "pi_1" });
  });

  it("gives the cart back when asking again finds it was not paid", async () => {
    back("pending");
    api.completeCheckoutSession.mockRejectedValueOnce(refused("processing"));
    show();
    await screen.findByText(l.paymentProcessing);
    api.completeCheckoutSession.mockRejectedValue(refused("requires_payment_method"));
    fireEvent.click(screen.getByText(l.checkAgain));
    await screen.findByText(l.continueToPayment);
    expect(text()).toContain(l.paymentNotTaken);
  });

  it("starts a membership only as far as it knows: confirming, not granted", async () => {
    back("succeeded", "membership");
    show();
    await screen.findByText(l.subscriptionStarted);
    expect(text()).toContain(l.subscriptionConfirming);
    expect(api.completeCheckoutSession).not.toHaveBeenCalled();
    expect(api.clearCartToken).toHaveBeenCalled();
  });

  it("keeps the cart when a membership was not paid for", async () => {
    back("failed", "membership");
    show();
    await screen.findByText(l.continueToPayment);
    expect(text()).toContain(l.paymentNotTaken);
    expect(api.clearCartToken).not.toHaveBeenCalled();
  });

  it("ignores an address with only half of it", async () => {
    at("/cart?checkout=s1");
    show();
    await screen.findByText(l.continueToPayment);
    expect(api.completeCheckoutSession).not.toHaveBeenCalled();
  });
});
