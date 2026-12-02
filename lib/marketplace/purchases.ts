import "server-only";

import { eq } from "drizzle-orm";
import { themePurchases, type DbHandle } from "@/lib/db";

/**
 * Granting and ending a theme licence (D54). One function each, shared by the
 * buyer's own return (`marketplace.confirmPurchase`) and Stripe's webhook on
 * the designer's account (`checkout.session.completed`, `charge.refunded`), so
 * the two paths cannot disagree about what paid or refunded means.
 */

type Purchase = typeof themePurchases.$inferSelect;

export type PaidOutcome = { status: "paid"; changed: boolean };

/**
 * Mark a purchase paid — only ever on Stripe's word that its Checkout Session
 * is paid. Idempotent: a purchase already paid is left as it is, so the buyer's
 * return and the webhook may arrive in either order, or both. An org may hold
 * several licences for one theme (each adds stores), so a second paid purchase
 * is not a duplicate.
 */
export async function markPurchasePaid(handle: DbHandle, purchase: Purchase, paymentIntentId: string | null): Promise<PaidOutcome> {
  if (purchase.status === "paid") return { status: "paid", changed: false };
  await handle
    .update(themePurchases)
    .set({ status: "paid", paidAt: new Date(), paymentIntentId })
    .where(eq(themePurchases.id, purchase.id));
  return { status: "paid", changed: true };
}

export { isFullRefund } from "./rules";
