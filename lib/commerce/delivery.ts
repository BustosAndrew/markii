import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { ShopperWording } from "../i18n/errors";
import {
  digitalAssets,
  downloadGrants,
  licenceKeys,
  orderLines,
  productDigitalAssets,
  products,
  type DbHandle,
  type DownloadGrant,
} from "../db";
import { issueKeys, owedForOrder } from "./licence-keys";
import { hasFile } from "./removed-files";

/**
 * Digital delivery (§18.8) — the D5 beachhead.
 *
 * Two rules shape everything here.
 *
 * **The grant is the entitlement; the URL is not.** A signed URL is minted per
 * redemption and lives five minutes. Anything durable — the download cap, the
 * expiry, the revocation after a refund — lives on the grant, because a URL that
 * has been handed out cannot be counted or withdrawn.
 *
 * **Bytes never pass through a route handler** (G5). The download route
 * redirects to storage; proxying would pay egress twice and time out a function
 * on a large file. The cost of that choice is that we meter bytes *authorised*
 * rather than delivered, which is stated where it is recorded rather than
 * quietly rounded away.
 */

/** The shopper's only credential for a grant. 256 bits, like the cart token. */
export function newGrantToken(): string {
  return randomBytes(32).toString("base64url");
}

export type GrantableItem = {
  orderLineId: number;
  productId: number;
  variantId: number | null;
};

/**
 * Why a grant cannot be redeemed right now. Each case is distinct because a
 * shopper who hit their download limit, one whose link expired, and one whose
 * order was refunded need three different messages — and only the last is not a
 * problem the merchant might want to fix for them.
 */
/**
 * `wording` is the sentence id a storefront shows in the shopper's language
 * (D55); absent on a revocation carrying the merchant's own reason, which is
 * shown as they wrote it. `message` stays English for API callers and tests.
 */
export type RedemptionRefusal =
  | { code: "revoked"; message: string; wording?: ShopperWording }
  | { code: "expired"; message: string; wording: ShopperWording; expiresAt: Date }
  | { code: "limit_reached"; message: string; wording: ShopperWording };

/** Whether a grant may be redeemed, and if not, precisely why. */
export function checkRedeemable(
  grant: Pick<
    DownloadGrant,
    "revokedAt" | "revokedReason" | "expiresAt" | "downloadLimit" | "downloadCount"
  >,
  now = new Date(),
): RedemptionRefusal | null {
  if (grant.revokedAt != null) {
    return {
      code: "revoked",
      message:
        grant.revokedReason ??
        "Access to this download was withdrawn. Contact the store if you think this is wrong.",
      wording: grant.revokedReason ? undefined : { id: "downloadRevoked", vars: {} },
    };
  }
  if (grant.expiresAt != null && grant.expiresAt.getTime() <= now.getTime()) {
    return {
      code: "expired",
      message: `This download link expired on ${grant.expiresAt.toISOString().slice(0, 10)}.`,
      wording: { id: "downloadExpired", vars: { date: grant.expiresAt.toISOString().slice(0, 10) } },
      expiresAt: grant.expiresAt,
    };
  }
  if (grant.downloadLimit != null && grant.downloadCount >= grant.downloadLimit) {
    return {
      code: "limit_reached",
      message: `This download has been used ${grant.downloadCount} of ${grant.downloadLimit} times.`,
      wording: {
        id: "downloadLimitReached",
        vars: { count: grant.downloadCount, limit: grant.downloadLimit },
      },
    };
  }
  return null;
}

/** When a grant should expire, given the product's policy. Null means never. */
export function expiryFor(downloadExpiryDays: number | null, from = new Date()): Date | null {
  if (downloadExpiryDays == null) return null;
  return new Date(from.getTime() + downloadExpiryDays * 24 * 60 * 60 * 1000);
}

export type IssuedDelivery = {
  grants: { id: number; token: string; assetId: number; fileName: string }[];
  licenceKeys: { id: number; key: string; productId: number }[];
  /** Keys paid for that the pool did not have. The next ones loaded go to this order (D97). */
  owedKeys: { productId: number; units: number }[];
};

/**
 * Issues downloads and licence keys for a completed order.
 *
 * Runs inside the completion transaction, so a paid order can never exist
 * without the access it was sold. The alternative — issuing afterwards — means a
 * crash between the two leaves a buyer charged for a file they cannot reach,
 * and nothing in the system knows it is missing.
 *
 * **One grant per asset per order, not per unit.** Buying three copies of an
 * ebook does not mean three separate download links; it means one entitlement.
 * Licence keys are the opposite — those *are* per unit, since a key is the thing
 * being sold.
 *
 * **An exhausted key pool does not fail the order** (`./licence-keys`). What is
 * missing is owed, and returned so the caller can put it on the order's timeline.
 */
export async function issueDelivery(
  tx: DbHandle,
  input: {
    orderId: number;
    orgId: string;
    customerId: number | null;
    email: string | null;
    items: (GrantableItem & { quantity: number })[];
  },
): Promise<IssuedDelivery> {
  const result: IssuedDelivery = { grants: [], licenceKeys: [], owedKeys: [] };
  if (input.items.length === 0) return result;

  const now = new Date();

  for (const item of input.items) {
    const [product] = await tx
      .select({
        downloadLimit: products.downloadLimit,
        downloadExpiryDays: products.downloadExpiryDays,
      })
      .from(products)
      .where(eq(products.id, item.productId))
      .limit(1);
    if (!product) continue;

    /**
     * Assets attached to the product as a whole (`variantId` null) plus any
     * attached to the exact variant bought. The null case is the common one — a
     * single ebook — and requiring a row per variant would make the simple
     * setup the fiddly one.
     */
    const attachments = await tx
      .select({ asset: digitalAssets })
      .from(productDigitalAssets)
      .innerJoin(digitalAssets, eq(digitalAssets.id, productDigitalAssets.assetId))
      .where(
        and(
          eq(productDigitalAssets.productId, item.productId),
          item.variantId == null
            ? isNull(productDigitalAssets.variantId)
            : sql`(${productDigitalAssets.variantId} is null or ${productDigitalAssets.variantId} = ${item.variantId})`,
        ),
      );

    for (const { asset } of attachments) {
      const token = newGrantToken();
      const [grant] = await tx
        .insert(downloadGrants)
        .values({
          token,
          orderId: input.orderId,
          orderLineId: item.orderLineId,
          assetId: asset.id,
          customerId: input.customerId,
          email: input.email,
          downloadLimit: product.downloadLimit,
          expiresAt: expiryFor(product.downloadExpiryDays, now),
        })
        .returning({ id: downloadGrants.id });

      result.grants.push({
        id: grant.id,
        token,
        assetId: asset.id,
        fileName: asset.fileName,
      });
    }
  }

  const { keys, owed } = await issueKeys(tx, input, input.items.map((i) => ({ ...i, units: i.quantity })), now);
  result.licenceKeys = keys;
  result.owedKeys = owed;
  return result;
}

/**
 * What an order bought, in the shape {@link issueDelivery} needs.
 *
 * Read from `order_lines` rather than the cart, because the lines are the
 * frozen record of what was actually sold (§18.7) and the cart may already have
 * been converted.
 *
 * **Each add-on is an item too**, on the line it was bought with, so refunding
 * that line takes back what the add-on delivered. Its variant is the option the
 * shopper chose, so files and keys kept for that option are included.
 */
export async function deliverableItems(
  tx: DbHandle,
  orderId: number,
): Promise<(GrantableItem & { quantity: number })[]> {
  const lines = await tx
    .select({
      id: orderLines.id,
      productId: orderLines.productId,
      variantId: orderLines.variantId,
      quantity: orderLines.quantity,
      addOns: orderLines.addOns,
    })
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .orderBy(orderLines.id);

  return lines.flatMap((l) => [
    ...(l.productId != null
      ? [{ orderLineId: l.id, productId: l.productId, variantId: l.variantId, quantity: l.quantity }]
      : []),
    ...l.addOns.map((a) => ({ orderLineId: l.id, productId: a.productId, variantId: a.variantId ?? null, quantity: l.quantity })),
  ]);
}

export type DeliveryPayload = {
  downloads: {
    fileName: string;
    sizeBytes: number;
    /** A page with a Download button, for a person. Opening it uses nothing. */
    url: string;
    /** For a program: this request answers with a redirect to the file, and uses one download. */
    fileRequest: { method: "POST"; url: string };
    downloadLimit: number | null;
    downloadsUsed: number;
    expiresAt: string | null;
  }[];
  licenceKeys: { key: string; productId: number }[];
  /** Keys paid for that the store has run out of. They are emailed once it has more (D97). */
  licenceKeysOwed: number;
};

/**
 * What a buyer receives, in the shape a checkout response returns.
 *
 * Built fresh on each call rather than stored, so a re-fetch after a retried
 * completion shows the current counts. The URLs here point at the **grant**
 * (`/download/:token`), never at storage: a storage URL expires in minutes and
 * would be dead by the time an emailed receipt is opened, while a grant link
 * works for as long as the merchant's policy allows. Opening that link shows a
 * page; the file itself is a `POST` (`fileRequest`), so a mail scanner that
 * opens every link uses none of the buyer's downloads (D133).
 *
 * This is what makes the D5 agent-purchase story actually finish — an agent
 * discovers, buys, and receives the goods in one exchange, with no address and
 * no shipping step.
 */
export async function deliveryForOrder(
  tx: DbHandle,
  orderId: number,
  storeBaseUrl: string,
): Promise<DeliveryPayload> {
  const grants = await tx
    .select({ grant: downloadGrants, asset: digitalAssets })
    .from(downloadGrants)
    .innerJoin(digitalAssets, eq(digitalAssets.id, downloadGrants.assetId))
    .where(and(eq(downloadGrants.orderId, orderId), isNull(downloadGrants.revokedAt), hasFile));

  const keys = await tx
    .select({ key: licenceKeys.key, productId: licenceKeys.productId })
    .from(licenceKeys)
    .where(and(eq(licenceKeys.orderId, orderId), isNull(licenceKeys.revokedAt)))
    .orderBy(licenceKeys.id);
  const owed = await owedForOrder(tx, orderId);

  const base = storeBaseUrl.replace(/\/$/, "");
  return {
    downloads: grants.map(({ grant, asset }) => ({
      fileName: asset.fileName,
      sizeBytes: asset.sizeBytes,
      url: `${base}/download/${grant.token}`,
      fileRequest: { method: "POST" as const, url: `${base}/api/download/${grant.token}` },
      downloadLimit: grant.downloadLimit,
      downloadsUsed: grant.downloadCount,
      expiresAt: grant.expiresAt?.toISOString() ?? null,
    })),
    licenceKeys: keys.map((k) => ({ key: k.key, productId: k.productId })),
    licenceKeysOwed: owed.reduce((n, o) => n + o.units, 0),
  };
}

/**
 * Withdraws an order's downloads. Softly, so the record of what was bought and
 * downloaded survives a dispute.
 *
 * **Pass only lines with every unit refunded.** A line's file is one download
 * however many were bought, so someone who paid for any of them keeps it (D97).
 */
export async function revokeDownloads(
  tx: DbHandle,
  orderId: number,
  reason: string,
  orderLineIds: number[],
): Promise<number> {
  if (orderLineIds.length === 0) return 0;
  const revoked = await tx
    .update(downloadGrants)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(
      and(
        eq(downloadGrants.orderId, orderId),
        isNull(downloadGrants.revokedAt),
        inArray(downloadGrants.orderLineId, orderLineIds),
      ),
    )
    .returning({ id: downloadGrants.id });
  return revoked.length;
}
