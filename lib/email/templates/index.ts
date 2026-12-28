export { digitalDelivery } from "./delivery";
export type { DeliveryItem, DeliveryLicenceKey, DeliveryMailContext } from "./delivery";
export {
  cancellationNotice,
  orderConfirmation,
  refundNotice,
  shippingNotice,
} from "./orders";
export type {
  CancellationNoticeInput,
  OrderMailContext,
  OrderMailLine,
  RefundNoticeInput,
  ShippingNoticeInput,
} from "./orders";
export {
  confirmSignupEmail,
  emailChangeEmail,
  emailChangeCurrentEmail,
  emailChangeNewEmail,
  magicLinkEmail,
  resetPasswordEmail,
} from "./auth";
export type { AuthMailContext } from "./auth";
export { abandonedCart } from "./cart";
export { trialEnding } from "./trial";
export { dunningNotice } from "./dunning";
export type { TrialEndingContext } from "./trial";
export type { AbandonedCartContext, AbandonedCartItem } from "./cart";
export type { RenderedEmail } from "./layout";

/**
 * The stable identifier written to `email_deliveries.template`.
 *
 * Stable is the point: a merchant asking "which of our emails is bouncing?"
 * cannot be answered from a subject line they have since reworded, and a
 * template rename must not orphan a year of delivery history. Add to this union
 * rather than reusing an existing id for different content.
 */
export const TEMPLATE_IDS = [
  "order_confirmation",
  "shipping_notice",
  "refund_notice",
  "cancellation_notice",
  "digital_delivery",
  /** Keys the store had run out of when the order was placed (D97). */
  "licence_keys",
  /**
   * Shopper account mail (§24). Separate ids per action so "which of our emails
   * is bouncing?" stays answerable — a single `auth` id would merge a
   * confirmation nobody clicked with a password reset that never arrived.
   */
  "auth_confirm_signup",
  "auth_reset_password",
  "auth_magic_link",
  "auth_email_change",
  /** The one merchant email a shopper did not ask for — see templates/cart.ts. */
  "abandoned_cart",
  /** A bank payment that takes days, and one that did not go through (D169). */
  "payment_on_its_way",
  "payment_not_completed",
  /** A membership renewal that failed, and one that ended unpaid (D73). */
  "membership_renewal_failed",
  "membership_ended",
  /** The terms of a renewing membership, on joining (D117). */
  "membership_joined",
  /** A week before a member who started free, or at a lower first price, is charged in full (D116). */
  "membership_first_charge",
] as const;

export type TemplateId = (typeof TEMPLATE_IDS)[number];
export { signupReview } from "./signup-review";
export type { SignupReviewContext } from "./signup-review";
export { jobReport } from "./job-report";
export { salesStopped } from "./sales-stopped";
export { unmatchedPaymentNotice } from "./lost-payment";
export { bankPaymentNotice, paymentNotCompleted, paymentOnItsWay } from "./bank-payment";
export { disputeNotice } from "./dispute";
export { disputeReminder } from "./dispute-reminder";
export { refundAlert } from "./refund-alert";
