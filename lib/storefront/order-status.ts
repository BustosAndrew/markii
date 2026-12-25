import type { StoreLabels } from "@markii/renderer/i18n";
import type { Order } from "../db";

/** Where an order stands, in the shopper's words: the money, then the parcel when there is one to speak of. */
export function orderStatus(
  order: Pick<Order, "status" | "cancelledAt" | "financialStatus" | "fulfillmentStatus">,
  a: StoreLabels["account"],
): string[] {
  if (order.cancelledAt || order.status === "cancel") return [a.statusCancelled];
  if (order.financialStatus === "refunded") return [a.statusRefunded];
  const money = order.financialStatus === "partially_refunded" ? a.statusPartlyRefunded : a.statusPaid;
  const parcel = {
    not_required: null,
    unfulfilled: a.notShipped,
    partially_fulfilled: a.partlyShipped,
    fulfilled: a.shipped,
  }[order.fulfillmentStatus];
  return parcel ? [money, parcel] : [money];
}

/** A tracking address is whatever the merchant pasted, so only a web link becomes one. */
export function webLink(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null;
}
