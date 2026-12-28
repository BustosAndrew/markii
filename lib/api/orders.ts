import { invokeAction } from "./actions";
import { apiGet, buildQuery } from "./client";
import type { DisputeState } from "../payments/dispute-state";
import type { Order, Paginated } from "./types";

/**
 * Orders service (§13). Reads only — every order mutation is a registry action
 * (`orders.refund`, `orders.cancel`, `orders.fulfill`, `orders.updateShipment`,
 * `orders.cancelShipment`, `orders.updateContact`, `orders.addNote`,
 * `orders.resendConfirmation`) invoked
 * through `lib/api/actions.ts`.
 */

export type OrderListItem = Order & {
  customerId: number | null;
  customer: { id: number; email: string; name: string | null } | null;
  /**
   * `itemised: false` means the order predates §18.7 and has no lines — show it
   * as unknown, not as one line of `quantity`. `GET /api/orders/:id` says the
   * same thing about the same orders.
   */
  itemised: boolean;
  lineCount: number;
  unitCount: number;
  refundableMinor: number;
  /** §20. How the newest dispute on it stands; null when there is none. */
  dispute: DisputeState | null;
};

/**
 * Totals for the **filtered set**, grouped by currency and never summed across
 * it: a store selling in USDC and USD has two totals, and one merged number
 * would not be money in either. Render one row per currency.
 *
 * `grossMinor` counts successful orders only — `orderCount` still covers every
 * matched row, so a pending-only filter shows its rows with a zero gross rather
 * than looking empty.
 */
export type OrderTotals = {
  orderCount: number;
  /** Matched x402 orders. A test network, so they are in no currency's figures (D83). */
  testOrderCount: number;
  byCurrency: {
    currency: string;
    orderCount: number;
    paidOrderCount: number;
    grossMinor: number;
    refundedMinor: number;
    netMinor: number;
  }[];
};

export type OrdersResponse = {
  items: OrderListItem[];
  total: number;
  page: number;
  limit: number;
  totals: OrderTotals;
};

/**
 * The filters the route actually supports. §13 also sketches `channelId`,
 * `environment`, and `exception`; none of those are columns on `orders`, and the
 * route answers 400 rather than pretending to filter on them.
 */
export type OrdersQuery = {
  /** An order number (with or without `#`), an email address or a transaction hash. */
  q?: string;
  /** The number people see. Two stores can both have it, so add `siteId` to get one order. */
  number?: number;
  siteId?: number;
  customerId?: number;
  productId?: number;
  status?: Order["status"];
  financialStatus?: Order["financialStatus"];
  fulfillmentStatus?: Order["fulfillmentStatus"];
  /** The payment rail. x402 and Stripe are peers — label whichever is shown. */
  provider?: Order["provider"];
  from?: string;
  to?: string;
  /** The time zone a date-only `from` and `to` are days in. UTC without it. */
  tz?: string;
  page?: number;
  limit?: number;
  sort?: "-createdAt" | "createdAt" | "amountCents" | "-amountCents";
};

/**
 * Bank payments that have not arrived (D169), oldest first. **None is an order**: it has no order number,
 * and nothing in it should be sent. `store.id` works as the list's `siteId` filter.
 */
export type PendingPaymentsResponse = Paginated<{
  id: string;
  store: { id: number; name: string };
  email: string | null;
  amountMinor: number;
  currency: string;
  items: { title: string; variantTitle: string | null; quantity: number }[];
  since: string;
}>;

/** A line as sold — a snapshot, not a join against today's catalog. */
export type OrderLine = {
  id: number;
  orderId: number;
  productId: number | null;
  variantId: number | null;
  title: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  /** `name` carries the option bought ("Mug — Blue"); `variantId` is absent on orders from before 2026-12-23. */
  addOns: { productId: number; variantId?: number | null; name: string; unitPriceMinor: number }[];
  quantityRefunded: number;
  quantityFulfilled: number;
  /** False: a download, licence key or membership, never shipped (D92). Null on lines from before it was recorded. */
  requiresShipping: boolean | null;
  /** Pre-derived by the API so a screen cannot compute them differently. */
  quantityRefundable: number;
  quantityUnfulfilled: number;
  /** Where its stock left from; the one that gave the most, when that was several. */
  locationId: number | null;
  /** Units from each, when they left from several (D155). A restocked refund goes back the same way. */
  stockFrom: { locationId: number; quantity: number }[] | null;
  createdAt: string;
};

export type OrderRefund = {
  id: number;
  orderId: number;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  shippingMinor: number;
  amountMinor: number;
  netSalesMinor: number;
  currency: string;
  reason: "requested_by_customer" | "duplicate" | "fraudulent" | "item_unavailable" | "other";
  note: string | null;
  restock: boolean;
  /** `manual` — the merchant sent the money. `processor` — a rail did. */
  method: "manual" | "processor";
  rail: "stripe" | "x402" | "manual" | "external";
  processorReference: string | null;
  lines: { id: number; refundId: number; orderLineId: number; quantity: number }[];
  /**
   * `true` when Markii issued this refund on the card rail, `false` when the
   * merchant moved the money and Markii recorded it — the only possibility on
   * x402, whose settlement is irreversible (§18.7).
   *
   * **Read it rather than assuming either way.** The two look identical in a
   * list and are not the same event, and Markii never holds merchant funds in
   * either case: a card refund comes out of the merchant's own Stripe balance.
   */
  moneyMovedByMarkii: boolean;
  createdAt: string;
};

export type OrderFulfillment = {
  id: number;
  orderId: number;
  status: "pending" | "shipped" | "delivered" | "cancelled";
  trackingNumber: string | null;
  carrier: string | null;
  trackingUrl: string | null;
  notifiedCustomer: boolean;
  note: string | null;
  lines: { id: number; fulfillmentId: number; orderLineId: number; quantity: number }[];
  /** Always `false`: Markii does no carrier integration (`docs/PLAN.md` §3). */
  trackingVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ShipmentUpdate = {
  fulfillmentId: number;
  status?: "shipped" | "delivered";
  /** Null clears one of these. */
  trackingNumber?: string | null;
  carrier?: string | null;
  /** `http` or `https` only. */
  trackingUrl?: string | null;
  note?: string | null;
  /** Emails the customer the details as they now stand. */
  notifyCustomer?: boolean;
};

/** Corrects a shipment's details. Undoable. Which units went out changes only by cancelling it (D98). */
export function updateShipment(body: ShipmentUpdate, init?: RequestInit) {
  return invokeAction("orders.updateShipment", body, init);
}

/** Its units go back to waiting to be shipped. The customer is not told. */
export function cancelShipment(body: { fulfillmentId: number; reason?: string }, init?: RequestInit) {
  return invokeAction("orders.cancelShipment", body, init);
}

export type OrderContactUpdate = {
  orderId: number;
  email?: string;
  /** The whole address. Accepted only while something is still to be sent. */
  shippingAddress?: OrderAddress;
  /** Emails the receipt, download links and licence keys to the address now on the order. */
  sendReceipt?: boolean;
};

export type OrderContactUpdated = {
  orderId: number;
  changed: ("email" | "shippingAddress")[];
  /** The country, state or postal code changed. What was charged for tax and delivery did not. */
  placeChanged: boolean;
  /** Tier names of a guest's memberships that went with the new email address. */
  membershipsMoved: string[];
  membershipsStayed: { tierName: string; why: "in_use" | "already_has" | "other_purchase" }[];
  receiptQueued: boolean;
};

/** Corrects the email or delivery address on one order (D103). Not undoable. */
export function updateOrderContact(body: OrderContactUpdate, init?: RequestInit) {
  return invokeAction<OrderContactUpdated>("orders.updateContact", body, init);
}

export type OrderEvent = {
  id: number;
  orderId: number;
  type:
    | "placed"
    | "note"
    | "refunded"
    | "cancelled"
    | "fulfilled"
    | "fulfillment_updated"
    | "email_sent"
    | "email_failed";
  message: string;
  data: Record<string, unknown>;
  visibility: "internal" | "customer";
  actorType: "user" | "agent" | "token" | "system" | "operator";
  actorLabel: string | null;
  createdAt: string;
};

/** §20. A customer's dispute with their bank. Its own page is `/dashboard/orders/disputes/{id}`. */
export type OrderDispute = {
  id: string;
  state: DisputeState;
  /** The bank is only asking, and no money has been taken. */
  inquiry: boolean;
  appeal: boolean;
  /** A sentence, or null when the bank gave no reason. */
  reason: string | null;
  amountMinor: number;
  currency: string;
  /** Set only while `state` is `needs_reply`. Null then too if the bank takes no reply. */
  replyBy: string | null;
  /** The reply can be sent from its page in Markii (D165). */
  canReply: boolean;
  /** The payment at Stripe. `inMarkii`: a Markii Payments account, seen on `/dashboard/payments`. */
  reply: { inMarkii: boolean; url: string };
  livemode: boolean;
  openedAt: string;
};

/** §18.8. The grant's token is deliberately absent — it is the buyer's credential. */
export type OrderDownload = {
  id: number;
  fileName: string;
  sizeBytes: number;
  downloadsUsed: number;
  downloadLimit: number | null;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  lastDownloadedAt: string | null;
  /** False once revoked, or once the file is deleted. */
  redeemable: boolean;
  /** The merchant deleted the file, so nobody can download it. Reissuing changes nothing. */
  fileDeleted: boolean;
  createdAt: string;
};

export type OrderLicenceKey = {
  id: number;
  key: string;
  productId: number | null;
  /** The line it was sold on, an add-on's included. */
  orderLineId: number | null;
  assignedAt: string | null;
  /** Taken back by a refund or cancellation. Off sale until `resellLicenceKey`. */
  revokedAt: string | null;
};

/** Write it out with `addressLines` (`lib/address.ts`). */
export type OrderAddress = {
  name?: string | null;
  line1: string;
  line2?: string | null;
  city: string;
  province?: string | null;
  postalCode?: string | null;
  country: string;
  phone?: string | null;
};

/** What `GET /api/orders/:id` returns: the whole order in one response. */
export type OrderDetail = Order & {
  customerId: number | null;
  /** Null for guest and agent-placed orders — `email` still carries the buyer. */
  customer: { id: number; email: string; name: string | null } | null;
  /**
   * The buyer's details were erased (D100): `email` is null and `shippingAddress`
   * keeps only the country and state.
   */
  customerErased: boolean;
  /**
   * Where it goes (D88). Null when the shopper gave none. A download's order can
   * have one too, given to work out the tax.
   */
  shippingAddress: OrderAddress | null;
  /** The delivery option chosen, by the name it had then. Null when no rate applied. */
  shippingMethod: string | null;
  lines: OrderLine[];
  /**
   * `false` for orders placed before §18.7 and the earliest x402 orders. They
   * were never itemised, and inventing lines from today's catalog would show a
   * merchant prices nobody paid.
   */
  itemised: boolean;
  refunds: OrderRefund[];
  /** Newest first. Empty for almost every order, and always for x402, which has no disputes. */
  disputes: OrderDispute[];
  fulfillments: OrderFulfillment[];
  timeline: OrderEvent[];
  downloads: OrderDownload[];
  licenceKeys: OrderLicenceKey[];
  /** Paid for and not given out, because the product had none left (D97). Empty when nothing is owed. */
  licenceKeysOwed: { orderLineId: number; productId: number; productName: string; units: number }[];
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    taxMinor: number;
    shippingMinor: number;
    totalMinor: number;
    refundedMinor: number;
    refundableMinor: number;
    currency: string;
  };
};

export function listOrders(query?: OrdersQuery, init?: RequestInit) {
  return apiGet<OrdersResponse>("/api/orders", query, init);
}

export function getOrder(id: number, init?: RequestInit) {
  return apiGet<OrderDetail>(`/api/orders/${id}`, undefined, init);
}

/**
 * A download URL, not a fetch — the browser needs to navigate to it for the
 * `content-disposition` attachment to land as a file.
 *
 * Pass the **same filters the screen is showing**; the route applies them from
 * the same builder, so the file matches the list. Over 10,000 rows it answers
 * 400 rather than handing back a truncated ledger, so a link that opens in a new
 * tab should be prepared to surface that error.
 */
export function ordersExportUrl(query?: Omit<OrdersQuery, "page" | "limit" | "sort">) {
  return `/api/orders/export${buildQuery(query)}`;
}
