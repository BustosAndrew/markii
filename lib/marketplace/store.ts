import "server-only";

import { ApiError } from "@/lib/api";
import { packageSourceRows } from "@/lib/builder/queries";
import { bundleImages } from "@/lib/builder/theme-assets";
import { getIntegration } from "@/lib/integrations";
import { stripeConfigured } from "@/lib/payments";
import { PRIVATE_BUCKET, uploadFile } from "@/lib/storage";
import { packageFromDesign } from "@markii/renderer/theme-package";
import type { NodeInput } from "@markii/renderer/tree";
import { stripeFetch } from "../http/outbound";

/**
 * The marketplace's server half (D53, D54): freezing a store's design into a
 * listing version, and the Stripe calls on the designer's own account.
 */

export function versionPath(orgId: string, listingId: number, version: number): string {
  return `${orgId}/marketplace/${listingId}/v${version}.json`;
}

export type FrozenVersion = { path: string; themeId: string; documents: number; images: number; bytes: number };

/**
 * Freeze a store's **published** design as a theme package file, images inside.
 *
 * Published, not draft: a reviewer approves what shoppers of that store
 * already see, and the designer cannot slip unreviewed work in. Refused when an
 * image is hosted anywhere but the designer's own uploads (D53) — a hotlink in
 * a sold theme breaks, or tracks buyers, the day its host changes — or when one
 * of their own could not be read. Head code never travels (`packageFromDesign`).
 *
 * Writes the file before the listing row is updated, because storage is not
 * part of the transaction; a refused submission can leave a file behind at a
 * version number the next submission overwrites.
 */
export async function freezeDesign(input: {
  orgId: string;
  siteId: number;
  /** `sites.themeId` — where the published theme lives. */
  siteThemeId: string;
  listingId: number;
  version: number;
  name: string;
}): Promise<FrozenVersion> {
  const rows = await packageSourceRows(input.siteId);
  const pkg = rows
    ? packageFromDesign({
        name: input.name,
        source: "published",
        publishedThemeId: input.siteThemeId,
        design: rows.design,
        documents: rows.documents,
        savedBlocks: rows.savedBlocks.map((b) => ({ name: b.name, node: b.node as NodeInput })),
      })
    : null;
  if (!pkg) {
    throw new ApiError("CONFLICT", 409, "That store has not published a design yet. Publish it first — a listing sells the published design.", {
      reason: "nothing_published",
    });
  }

  const { file, report } = await bundleImages(pkg, input.orgId);
  if (report.external.length > 0 || report.unreadable.length > 0) {
    throw new ApiError(
      "CONFLICT",
      409,
      "Every image in a marketplace theme must be one of your own uploads. Upload these to your store and use them instead.",
      { reason: "external_images", external: report.external, unreadable: report.unreadable },
    );
  }

  const path = versionPath(input.orgId, input.listingId, input.version);
  const body = Buffer.from(JSON.stringify(file));
  const stored = await uploadFile({ bucket: PRIVATE_BUCKET, path, body, contentType: "application/json", upsert: true });
  if (!stored.ok) {
    throw new ApiError(
      stored.code === "configuration_required" ? "CONFIGURATION_REQUIRED" : "UPSTREAM_ERROR",
      stored.code === "configuration_required" ? 503 : 502,
      "The theme could not be stored for review. Nothing was submitted; try again.",
      { reason: stored.code },
    );
  }
  return { path, themeId: file.theme.themeId, documents: file.documents.length, images: report.bundled, bytes: body.length };
}

/**
 * The connected Stripe account a paid theme's buyers pay — the designer org's
 * own, connected in Settings → Payments. Null when not connected, which is
 * reported to the designer rather than discovered by a buyer at checkout.
 */
export async function sellerAccount(orgId: string): Promise<string | null> {
  if (!stripeConfigured()) return null;
  const connection = await getIntegration(orgId, "stripe");
  return connection?.status === "connected" && connection.config.accountId ? String(connection.config.accountId) : null;
}

/** Pinned like every Stripe call here; the reasoning is in `lib/billing/stripe-billing.ts`. */
const API_VERSION = "2026-07-29.dahlia";
const API = "https://api.stripe.com/v1";

type StripeResult<T> = { ok: true; data: T } | { ok: false; message: string };

/**
 * A call **on the designer's account**. The `Stripe-Account` header is the
 * whole point: without it the session would be created on Markii's platform
 * account and the buyer's money would land in Markii's balance — exactly what
 * D4 forbids. There is deliberately no fee parameter anywhere in this file.
 */
async function onSellerAccount<T>(accountId: string, path: string, init: { method: "GET" | "POST"; body?: URLSearchParams; idempotencyKey?: string }): Promise<StripeResult<T>> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return { ok: false, message: "Card payments are not available on this platform yet." };
  const headers: Record<string, string> = {
    authorization: `Bearer ${secret}`,
    "Stripe-Version": API_VERSION,
    "Stripe-Account": accountId,
  };
  if (init.body) headers["content-type"] = "application/x-www-form-urlencoded";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  let res: Response;
  try {
    res = await stripeFetch(`${API}${path}`, { method: init.method, headers, body: init.body?.toString() });
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not reach Stripe." };
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) return { ok: false, message: json.error?.message ?? `Stripe returned ${res.status}.` };
  return { ok: true, data: json };
}

/** The Stripe Checkout request for one theme purchase — exported so a test can pin what is sent. */
export function checkoutSessionBody(input: {
  purchaseId: number;
  listingId: number;
  buyerOrgId: string;
  name: string;
  priceMinor: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
}): URLSearchParams {
  return new URLSearchParams({
    mode: "payment",
    // Unscaled: Stripe and Markii both count in the currency's smallest unit (D31).
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": input.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(input.priceMinor),
    "line_items[0][price_data][product_data][name]": `${input.name} — Markii theme`,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: String(input.purchaseId),
    // Legible from the designer's own Stripe dashboard, where they will look.
    "metadata[markii_theme_purchase_id]": String(input.purchaseId),
    "metadata[markii_theme_listing_id]": String(input.listingId),
    "metadata[markii_buyer_org_id]": input.buyerOrgId,
  });
}

export type CheckoutSession = { id: string; url: string | null; payment_status: string; status: string; payment_intent: string | null; client_reference_id: string | null };

export function createThemeCheckout(accountId: string, input: Parameters<typeof checkoutSessionBody>[0]) {
  return onSellerAccount<CheckoutSession>(accountId, "/checkout/sessions", {
    method: "POST",
    body: checkoutSessionBody(input),
    // One Checkout Session per purchase row, however often the button is pressed.
    idempotencyKey: `markii_theme_purchase_${input.purchaseId}`,
  });
}

export function retrieveThemeCheckout(accountId: string, sessionId: string) {
  return onSellerAccount<CheckoutSession>(accountId, `/checkout/sessions/${encodeURIComponent(sessionId)}`, { method: "GET" });
}
