import { cookies } from "next/headers";
import type { Order, OrderLine, Site } from "@/lib/db";
import { shopperError } from "@/lib/api";
import type { ShopperOrder } from "@/lib/storefront/shopper-orders";

/**
 * Milo Studio, the example store Markii's home page links to (`pnpm example:store`).
 *
 * Its shoppers are visitors looking at Markii, and a public demo would fill with spam
 * accounts, so it takes no sign-ups: they walk through creating an account with details
 * already filled in, and get one made-up shopper, drawn by the pages every store uses.
 * The orders are here and not in the database, where jobs would email them and totals
 * count them.
 */
export const EXAMPLE_ORG_ID = "org_markiiexamples000000";

export const isExampleStore = (site: Pick<Site, "orgId">) => site.orgId === EXAMPLE_ORG_ID;

/** Whether this visitor is "signed in" to the made-up account. */
export const EXAMPLE_COOKIE = "markii_example_account";
export const exampleSignedIn = async () => (await cookies()).has(EXAMPLE_COOKIE);

export const EXAMPLE_SHOPPER = { id: 0, email: "sam@example.com" };

/** Every route that takes a password or an email address for an account calls this first. */
export function refuseExampleSignIn(site: Pick<Site, "orgId">) {
  if (isExampleStore(site)) throw shopperError("FORBIDDEN", 403, "accountsNotConfigured");
}

type Item = [title: string, option: string | null, priceMinor: number, quantity: number];
type Example = { number: number; daysAgo: number; items: Item[]; shippingMinor: number; tracking?: string };

const ORDERS: Example[] = [
  { number: 1042, daysAgo: 1, items: [["Milo floor lamp", "Olive", 24000, 1]], shippingMinor: 0 },
  { number: 1027, daysAgo: 38, items: [["Milo table lamp", "Ink", 9500, 1], ["Warm bulb", null, 1800, 2]], shippingMinor: 1200, tracking: "EXAMPLE-1027" },
  { number: 1009, daysAgo: 121, items: [["Cord dimmer", null, 2400, 1]], shippingMinor: 1200, tracking: "EXAMPLE-1009" },
];

const DAY = 24 * 60 * 60 * 1000;

function build(o: Example, now: number): ShopperOrder {
  const placed = new Date(now - o.daysAgo * DAY);
  const lines = o.items.map(([title, variantTitle, price, quantity], i) => ({ id: i + 1, title, variantTitle, quantity, subtotalMinor: price * quantity, addOns: [] }));
  const subtotalMinor = lines.reduce((sum, l) => sum + l.subtotalMinor, 0);
  const order = {
    id: o.number,
    number: o.number,
    createdAt: placed,
    status: "settled",
    cancelledAt: null,
    financialStatus: "paid",
    fulfillmentStatus: o.tracking ? "fulfilled" : "unfulfilled",
    currency: "USD",
    subtotalMinor,
    discountMinor: 0,
    shippingMinor: o.shippingMinor,
    taxMinor: 0,
    refundedMinor: 0,
    amountCents: subtotalMinor + o.shippingMinor,
    shippingAddress: { name: "Sam Example", line1: "12 Lamplight Lane", city: "Portland", province: "OR", postalCode: "97205", country: "US" },
    shippingMethod: "Standard",
  };
  return {
    // Only what the account pages read: the rest of an order row has no meaning here.
    order: order as unknown as Order,
    lines: lines as unknown as OrderLine[],
    shipments: o.tracking ? [{ id: 1, carrier: "Example Post", trackingNumber: o.tracking, trackingUrl: null, createdAt: new Date(placed.getTime() + 2 * DAY) }] : [],
  };
}

export const exampleOrders = (now = Date.now()): ShopperOrder[] => ORDERS.map((o) => build(o, now));
export const exampleOrder = (number: number): ShopperOrder | null => exampleOrders().find((o) => o.order.number === number) ?? null;
