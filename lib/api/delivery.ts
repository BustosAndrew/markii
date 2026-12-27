import { invokeAction } from "./actions";
import { apiDelete, apiGet, apiPost } from "./client";
import { callWhenLive } from "./planned";
import { ApiClientError } from "./types";
import { MAX_FILE_BYTES, limitLabel } from "../upload-limits";

const DELIVERY_SECTION = "API §18.8";

/**
 * Digital delivery — the files a merchant sells (§18.8).
 *
 * **This service was missing entirely until 2026-08-10, and that was the gap
 * worth finding.** Every piece of §18.8 has been built and passing on the
 * backend for weeks: upload, attach, download policy, signed per-purchase URLs,
 * reissue, revoke. None of it had a typed client, so no screen could reach any
 * of it — a merchant could not upload a file, attach one to a product, or set a
 * download limit. `docs/DECISIONS.md` D5 names creators and digital-goods
 * sellers as the **beachhead segment**, so this was the launch feature for the
 * launch audience, reachable from nowhere.
 *
 * It is the same failure CLAUDE.md records as having happened once before —
 * "endpoints were live and reachable from no screen" — recurring somewhere
 * nobody had looked, because `docs/API.md` marked §18.8 live and the badge was
 * telling the truth about the backend.
 *
 * **The split between route and action is deliberate and load-bearing.** Bytes
 * go straight from the browser to storage (D62), never through an action, which
 * writes its input to an audit table. Everything a merchant then *does* with an
 * asset is an action (§22 rule 1).
 */

const DELIVERY_API_LIVE = true;

/**
 * **No `url` field, and it is not an oversight.** The store is private; a
 * durable address for a paid file is one leak away from being the product.
 * Shoppers get a short-lived signed URL minted per paid download instead.
 */
export type DigitalAsset = {
  id: number;
  orgId: string;
  siteId: number | null;
  storagePath: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  label: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Usage against the plan's G5 allowance (`docs/PRICING.md` §3). Shape matches
 * `mediaUsageFor` (`lib/commerce/media-usage.ts`), not a guessed rename:
 * delivery is metered as authorised bytes in the current calendar month.
 *
 * **The two quotas behave differently** — read `enforcement`, do not infer it:
 * storage is `enforced` (an upload that would not fit answers `409
 * QUOTA_EXCEEDED`; stored files keep serving), delivery is `reported` (shown,
 * never refused, never billed). `quota` is always present on the live route.
 */
export type MediaUsage = {
  storageBytes: number;
  deliveryBytes: number;
  periodStart: string;
  quota: { storageBytes: number; deliveryBytes: number } | null;
  storageRatio: number | null;
  deliveryRatio: number | null;
  enforcement: { storage: "enforced"; delivery: "reported" };
};

/**
 * `details` on a `409 QUOTA_EXCEEDED` from {@link uploadDigitalAsset}. Show
 * `resolution`; `overByBytes` is how much must be freed for this file to fit.
 * `arrivingBytes` is what uploads still in progress will take.
 */
export type StorageQuotaExceeded = {
  quota: "storage";
  storageBytes: number;
  arrivingBytes: number;
  quotaBytes: number;
  fileBytes: number;
  overByBytes: number;
  resolution: string;
};

export type DigitalAssetList = {
  items: DigitalAsset[];
  total: number;
  page: number;
  limit: number;
  usage: MediaUsage;
};

export function listDigitalAssets(
  params: { siteId?: number; page?: number; limit?: number } = {},
  init?: RequestInit,
) {
  return callWhenLive(DELIVERY_API_LIVE, DELIVERY_SECTION, () =>
    apiGet<DigitalAssetList>("/api/digital-assets", params, init),
  );
}

type StartedUpload = { uploadId: string; pathname: string; expiresAt: string };

/**
 * Uploads a file a merchant sells, straight from the browser to storage (D62).
 *
 * Three calls and the transfer: start (every check, so a file that will be
 * refused is refused before it is sent), the SDK's own request for permission,
 * then finish, which creates the asset. `onProgress` gets 0–100. Aborting
 * `signal`, or any failure, hands the reserved allowance back.
 *
 * Deliberately **no client-side type allowlist**, unlike `uploadProductImage`:
 * a merchant may sell any file type. The size limit is checked here only to
 * answer at once — the server holds it, along with the plan's storage
 * allowance (`409 QUOTA_EXCEEDED`, {@link StorageQuotaExceeded} in `details`).
 * `503 CONFIGURATION_REQUIRED` reaches the caller intact: no storage on this
 * deployment is an operator's problem, and `isConfigurationRequired` is how a
 * screen tells that apart from a failed upload.
 */
export async function uploadDigitalAsset(
  file: File,
  opts: { siteId?: number; label?: string; onProgress?: (percent: number) => void; signal?: AbortSignal } = {},
): Promise<DigitalAsset & { usage: MediaUsage }> {
  if (file.size === 0) throw new ApiClientError(400, "VALIDATION_ERROR", "This file is empty.");
  if (file.size > MAX_FILE_BYTES) {
    throw new ApiClientError(400, "VALIDATION_ERROR", `Files can be up to ${limitLabel(MAX_FILE_BYTES)} each. This one is larger.`);
  }
  const contentType = file.type || "application/octet-stream";
  const { uploadId, pathname } = await apiPost<StartedUpload>("/api/digital-assets/uploads", {
    fileName: file.name || "download",
    contentType,
    sizeBytes: file.size,
    siteId: opts.siteId ?? null,
    label: opts.label ?? null,
  });
  const base = `/api/digital-assets/uploads/${uploadId}`;
  try {
    // Loaded on use: only someone uploading a file needs it.
    const { uploadPresigned } = await import("@vercel/blob/client");
    await uploadPresigned(pathname, file, {
      access: "private",
      handleUploadUrl: `${base}/permit`,
      contentType,
      multipart: true,
      abortSignal: opts.signal,
      onUploadProgress: ({ percentage }) => opts.onProgress?.(percentage),
    });
  } catch {
    // Best effort: an upload nobody cancels is cleared by the nightly sweep.
    await apiDelete(base).catch(() => {});
    if (opts.signal?.aborted) throw new ApiClientError(0, "UPLOAD_CANCELED", "Upload canceled.");
    throw new ApiClientError(502, "UPLOAD_FAILED", "The upload was interrupted. Check your connection and try again.");
  }
  return apiPost<DigitalAsset & { usage: MediaUsage }>(`${base}/finish`, {});
}

export type LicenceKeysAdded = {
  productId: number;
  added: number;
  /** Already in the org's pool (or a repeat in the list) and not added again. */
  duplicatesIgnored: number;
  /** Unsold keys for the product now, every variant's included. */
  available: number;
  /** Orders that were owed a key and have now been given one. Their customers are emailed. */
  ordersGivenKeys: number[];
};

/** Puts a key a refund took back on sale again. Switch it off in your own software first. */
export function resellLicenceKey(body: { licenceKeyId: number }, init?: RequestInit) {
  return invokeAction("delivery.resellLicenceKey", body, init);
}

/** The merchant sent the owed keys themselves, so Markii must not send more. */
export function markOwedKeysSent(body: { orderId: number }, init?: RequestInit) {
  return invokeAction("delivery.markOwedKeysSent", body, init);
}

/**
 * Loads keys the merchant's own system issued; each unit sold claims one.
 * **Not undoable**, and there is no route that reads a key back out of the pool.
 * The counts are on `Product.licenceKeys` (detail only).
 */
export function addLicenceKeys(
  body: { productId: number; variantId?: number | null; keys: string[] },
  init?: RequestInit,
) {
  return invokeAction<LicenceKeysAdded>("delivery.addLicenceKeys", body, init);
}

/** Makes an uploaded asset part of what a product delivers. Undoable. */
export function attachAsset(
  body: { productId: number; assetId: number; variantId?: number | null; position?: number },
  init?: RequestInit,
) {
  return invokeAction("delivery.attachAsset", body, init);
}

/** Removes the attachment, not the file — the asset stays for other products. */
export function detachAsset(body: { attachmentId: number }, init?: RequestInit) {
  return invokeAction("delivery.detachAsset", body, init);
}

/** What a replaced file now is, under the id it always had. */
export type ReplacedFile = Pick<DigitalAsset, "id" | "fileName" | "contentType" | "sizeBytes" | "updatedAt"> & {
  /** Purchases whose link now gives the new file. */
  activeGrants: number;
};

/**
 * Puts a newer file in place of one being sold (D146). Upload it first with
 * {@link uploadDigitalAsset}; `newAssetId` is that upload, which stops being a
 * file of its own. Products keep it, past buyers get it from the link they
 * have, and the old file is deleted. Not undoable.
 */
export function replaceAsset(body: { assetId: number; newAssetId: number }, init?: RequestInit) {
  return invokeAction<ReplacedFile>("delivery.replaceFile", body, init);
}

/**
 * Deletes the underlying file.
 *
 * Distinct from detaching, and the more serious of the two: buyers who already
 * paid hold grants against this asset. Worth a confirmation step that says so.
 * Their records stay (`OrderDownload.fileDeleted`), and their links say the file
 * is gone.
 */
export function deleteAsset(body: { assetId: number }, init?: RequestInit) {
  return invokeAction("delivery.deleteAsset", body, init);
}

/**
 * How many times, and for how long, a buyer may download.
 *
 * `null` on either field means unlimited — not "unset". Render it as unlimited
 * rather than as an empty input, or a merchant will read a blank box as a value
 * they still need to supply.
 */
export function setDownloadPolicy(
  body: {
    productId: number;
    downloadLimit: number | null;
    downloadExpiryDays: number | null;
  },
  init?: RequestInit,
) {
  return invokeAction("delivery.setDownloadPolicy", body, init);
}

/**
 * Gives a buyer their download back — the support path.
 *
 * The common case is someone who hit their limit or let it expire through no
 * fault of their own. `unrevoke` is separate and deliberate: reinstating access
 * a merchant deliberately took away should be an explicit choice, not a
 * side effect of resetting a counter.
 */
export function reissueDownload(
  body: { grantId: number; resetCount?: boolean; extendDays?: number; unrevoke?: boolean },
  init?: RequestInit,
) {
  return invokeAction("delivery.reissueDownload", body, init);
}

/** Takes access away. `reason` is required — it is what the audit row explains. */
export function revokeDownload(body: { grantId: number; reason: string }, init?: RequestInit) {
  return invokeAction("delivery.revokeDownload", body, init);
}
