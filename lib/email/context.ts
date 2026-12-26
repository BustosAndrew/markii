import "server-only";

import { eq } from "drizzle-orm";
import { addressLines } from "../address";
import { db, orderLines, sites, type DbHandle, type Order, type OrderLine, type Site } from "../db";
import { translateOrderLines } from "../i18n/cart";
import { storefrontUrl } from "../queries";
import type { OrderMailContext } from "./templates";

/**
 * Turning stored rows into the shape a template renders.
 *
 * Kept out of the templates themselves so those stay pure — no database, no
 * clock — and can be tested by constructing an object rather than a store.
 */

/**
 * The store's name and reply address, for the From header and the footer.
 *
 * Falls back to the organization's name only if the site is gone, which happens
 * when a site is deleted out from under a historic order (`orders.siteId` is
 * `set null`). A receipt without a store name is still worth sending.
 */
export async function storeIdentity(
  siteId: number | null,
  handle: DbHandle = db,
): Promise<{ storeName: string; supportEmail: string | null; storeLanguage: string | null }> {
  if (siteId == null) return { storeName: "Your order", supportEmail: null, storeLanguage: null };
  const [site] = await handle
    .select({ name: sites.name, defaultLanguage: sites.defaultLanguage })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  return { storeName: site?.name ?? "Your order", supportEmail: null, storeLanguage: site?.defaultLanguage ?? null };
}

/**
 * Build the money and line context for an order email.
 *
 * `totalMinor` comes from `amountCents` — the v1 total field, which stays named
 * as it is (`CLAUDE.md`) — rather than being recomputed from subtotal, tax and
 * shipping. Those parts were frozen at checkout and the total is what was
 * actually charged; if they ever disagree, the customer's receipt must show the
 * charge, not our arithmetic.
 */
export function orderMailContext(input: {
  order: Order;
  lines: OrderLine[];
  storeName: string;
  supportEmail?: string | null;
  orderUrl?: string | null;
  /** The store's own language — what an order placed at its plain address is written in. */
  storeLanguage?: string | null;
}): OrderMailContext {
  const { order } = input;
  const lang = order.language ?? input.storeLanguage ?? null;
  return {
    storeName: input.storeName,
    orderId: order.id,
    currency: order.currency,
    lines: input.lines.map((l) => ({
      title: l.title,
      variantTitle: l.variantTitle,
      sku: l.sku,
      quantity: l.quantity,
      totalMinor: l.totalMinor,
    })),
    subtotalMinor: order.subtotalMinor,
    discountMinor: order.discountMinor,
    taxMinor: order.taxMinor,
    shippingMinor: order.shippingMinor,
    totalMinor: order.amountCents,
    orderUrl: input.orderUrl ?? null,
    supportEmail: input.supportEmail ?? null,
    address: order.shippingAddress ? addressLines(order.shippingAddress, lang ?? "en") : [],
    shippingMethod: order.shippingMethod,
    lang,
  };
}

/**
 * An order's lines as its mail names them — in the language it was bought in
 * (D55). Pass these, not the stored lines, to `orderMailContext` and to any
 * per-line list a notice carries, so one email does not mix two languages.
 */
export function localizedOrderLines<L extends OrderLine>(order: Pick<Order, "siteId" | "language">, lines: L[]): Promise<L[]> {
  return translateOrderLines(order.siteId, order.language ?? null, lines);
}

/**
 * The order's page in the buyer's account (D72), in the language they bought in.
 * Null for a guest: the page needs an account, and a button to a sign-in they
 * never made is worse than none.
 */
export function accountOrderUrl(
  order: Pick<Order, "id" | "customerId" | "language">,
  site: Pick<Site, "slug" | "customDomain" | "domainStatus" | "languages">,
): string | null {
  if (order.customerId === null) return null;
  const prefix = order.language && (site.languages ?? []).includes(order.language) ? `/${order.language}` : "";
  return `${storefrontUrl(site)}${prefix}/account/orders/${order.id}`;
}

/** Lines for an order, ordered stably so a receipt reads the same way twice. */
export function orderLinesFor(orderId: number, handle: DbHandle = db): Promise<OrderLine[]> {
  return handle.select().from(orderLines).where(eq(orderLines.orderId, orderId));
}
