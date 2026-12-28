import { and, asc, eq, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { z } from "zod";
import { badRequest, conflict, forbidden, notFound } from "../../api";
import {
  digitalAssets,
  downloadGrants,
  licenceKeys,
  orderEvents,
  orders,
  owedLicenceKeys,
  productDigitalAssets,
  products,
  variants,
} from "../../db";
import { expiryFor } from "../../commerce/delivery";
import { availableKeys, lockKeyPool, settleOwedKeys } from "../../commerce/licence-keys";
import { stockNeverCounted } from "../../commerce/live-stock";
import { hasFile, isRemoved, removedPath } from "../../commerce/removed-files";
import { sendOwedKeys } from "../../email/receipts";
import { deleteFile, PRIVATE_BUCKET } from "../../storage";
import { currentStoreScope } from "../../store-scope";
import { siteScope } from "../../tenancy";
import { patchInverse } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";
import { orderIdInput } from "../../commerce/order-number";

/**
 * Digital delivery configuration (§18.8) — the D5 beachhead.
 *
 * The **upload itself** is not an action: bytes go to `POST /api/digital-assets`
 * as multipart, because a registry action takes JSON and base64-ing a 2 GB file
 * through an audit log is not a thing to do. That route registers the asset;
 * everything a merchant then does *with* it lives here.
 */

async function ownedProduct(ctx: ActionContext, productId: number) {
  if (!ctx.actor.orgId) throw notFound("Product");
  const [row] = await ctx.db
    .select({ id: products.id, siteId: products.siteId, trackStock: products.trackStock })
    .from(products)
    .where(and(eq(products.id, productId), siteScope(ctx.actor.orgId, products.siteId)))
    .limit(1);
  if (!row) throw notFound("Product");
  return row;
}

async function hasLicenceKeys(ctx: ActionContext, productId: number): Promise<boolean> {
  const [row] = await ctx.db.select({ id: licenceKeys.id }).from(licenceKeys).where(eq(licenceKeys.productId, productId)).limit(1);
  return row !== undefined;
}

async function setTrackStock(ctx: ActionContext, productId: number, trackStock: boolean): Promise<void> {
  await ctx.db.update(products).set({ trackStock, updatedAt: new Date() }).where(eq(products.id, productId));
  ctx.recordDiff({ entity: "product", entityId: String(productId), path: "trackStock", before: !trackStock, after: trackStock });
}

async function ownedAsset(ctx: ActionContext, assetId: number, opts: { removedToo?: boolean } = {}) {
  if (!ctx.actor.orgId) throw notFound("Digital asset");
  const [row] = await ctx.db
    .select()
    .from(digitalAssets)
    .where(
      and(
        eq(digitalAssets.id, assetId),
        opts.removedToo ? undefined : hasFile,
        eq(digitalAssets.orgId, ctx.actor.orgId),
        // A store's own asset is reachable from that store only; a shared one
        // (no store) from any — `deleteAsset` and `replaceFile` ask more of a shared one.
        or(isNull(digitalAssets.siteId), siteScope(ctx.actor.orgId, digitalAssets.siteId)),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Digital asset");
  return row;
}

/**
 * A shared file may be sold by every store, so changing it reaches buyers in stores
 * this caller is not scoped to. That takes reach over all of them.
 */
function assertReachesBuyers(asset: { siteId: number | null }, doing: "delete" | "replace"): void {
  if (asset.siteId == null && currentStoreScope() !== "all") {
    throw forbidden(`This file is shared by every store. Only someone with access to all stores can ${doing} it.`);
  }
}

/** Held while a file goes or changes, so a sale cannot hand it out in between. In id order: two may be locked. */
async function lockAssets(ctx: ActionContext, ids: number[]): Promise<void> {
  await ctx.db.select({ id: digitalAssets.id }).from(digitalAssets).where(inArray(digitalAssets.id, ids)).orderBy(asc(digitalAssets.id)).for("update");
}

async function grantsOf(ctx: ActionContext, assetId: number): Promise<{ all: number; active: number }> {
  const [row] = await ctx.db
    .select({
      all: sql<number>`count(*)::int`,
      active: sql<number>`(count(*) filter (where ${downloadGrants.revokedAt} is null))::int`,
    })
    .from(downloadGrants)
    .where(eq(downloadGrants.assetId, assetId));
  return { all: Number(row.all), active: Number(row.active) };
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export const attachDigitalAsset = defineAction({
  id: "delivery.attachAsset",
  description:
    "Attach an uploaded file to a product, so buying it delivers a download. Omit variantId to " +
    "deliver the file for every variant — the usual case for a single ebook or template. A product " +
    "whose stock was never set stops counting it, so the download can be bought straight away; one " +
    "with a stock number, or with licence keys, keeps its count.",
  input: z
    .object({
      productId: z.number().int().positive(),
      assetId: z.number().int().positive(),
      variantId: z.number().int().positive().nullish(),
      position: z.number().int().min(0).default(0),
    })
    .strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  /**
   * Detaching is the inverse, and the attachment's id comes from the recorded
   * *result* rather than the diff — the diff is about the product, since that
   * is the entity a merchant recognises.
   */
  inverse: (recorded) => {
    const attachmentId = (recorded.result as { id?: number } | null)?.id;
    if (typeof attachmentId !== "number") return null;
    return {
      actionId: "delivery.detachAsset",
      input: { attachmentId },
      /**
       * Detaching records `digitalAssets` on the product, which is a list, not
       * the field this action wrote — there is no shared path to compare, so a
       * strict check would only ever pass vacuously. Detaching an attachment
       * that is already gone refuses on its own.
       */
      conflictCheck: "none" as const,
    };
  },
  async run(input, ctx) {
    const product = await ownedProduct(ctx, input.productId);
    const asset = await ownedAsset(ctx, input.assetId);

    if (input.variantId != null) {
      const [variant] = await ctx.db
        .select({ id: variants.id })
        .from(variants)
        .where(and(eq(variants.id, input.variantId), eq(variants.productId, input.productId)))
        .limit(1);
      // A variant from another product would create an attachment that can
      // never match a sale — configured, and silently delivering nothing.
      if (!variant) throw badRequest("That variant does not belong to this product");
    }

    const [row] = await ctx.db
      .insert(productDigitalAssets)
      .values({
        productId: input.productId,
        variantId: input.variantId ?? null,
        assetId: input.assetId,
        position: input.position,
      })
      .onConflictDoNothing()
      .returning();

    if (!row) throw conflict("That file is already attached to this product");

    ctx.recordDiff({
      entity: "product",
      entityId: String(input.productId),
      path: "digitalAssets",
      before: null,
      after: asset.fileName,
    });

    /**
     * A file has nothing to run out of, so a count nobody ever set stops here
     * (D61) — it would have shown the download as sold out. Licence keys *can*
     * run out, so a product with those keeps counting.
     */
    if (product.trackStock && (await stockNeverCounted(ctx.db, product.id)) && !(await hasLicenceKeys(ctx, product.id))) {
      await setTrackStock(ctx, product.id, false);
    }
    return row;
  },
});

export const detachDigitalAsset = defineAction({
  id: "delivery.detachAsset",
  description:
    "Stop delivering a file with a product. Downloads already granted to past buyers keep " +
    "working — detaching changes what future orders receive, it does not withdraw what was sold.",
  input: z.object({ attachmentId: z.number().int().positive() }).strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: false,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Attachment");
    const [existing] = await ctx.db
      .select({ attachment: productDigitalAssets })
      .from(productDigitalAssets)
      .innerJoin(products, eq(products.id, productDigitalAssets.productId))
      .where(
        and(
          eq(productDigitalAssets.id, input.attachmentId),
          siteScope(ctx.actor.orgId, products.siteId),
        ),
      )
      .limit(1);
    if (!existing) throw notFound("Attachment");

    await ctx.db.delete(productDigitalAssets).where(eq(productDigitalAssets.id, input.attachmentId));
    ctx.recordDiff({
      entity: "product",
      entityId: String(existing.attachment.productId),
      path: "digitalAssets",
      before: existing.attachment.assetId,
      after: null,
    });

    /**
     * The other half of attaching, and what makes undoing one safe: a product
     * left with no file, no membership and no stock ever set would otherwise
     * stay on sale and deliver nothing.
     */
    const { productId } = existing.attachment;
    const [bare] = await ctx.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.trackStock, false),
          isNull(products.grantsTierId),
          notExists(ctx.db.select({ one: sql`1` }).from(productDigitalAssets).where(eq(productDigitalAssets.productId, productId))),
        ),
      )
      .limit(1);
    if (bare && (await stockNeverCounted(ctx.db, productId))) await setTrackStock(ctx, productId, true);
    return { detached: true, id: input.attachmentId };
  },
});

export const deleteDigitalAsset = defineAction({
  id: "delivery.deleteAsset",
  description:
    "Delete an uploaded file permanently, removing it from storage and from every product. **Past buyers " +
    "lose access** — their download links will report the file as gone. The record of who bought and " +
    "downloaded it is kept. To give them a newer version use delivery.replaceFile, and to only stop " +
    "selling it, delivery.detachAsset.",
  input: z.object({ assetId: z.number().int().positive() }).strict(),
  permission: "catalog.write",
  /** Irreversible, and it reaches backwards into orders people already paid for. */
  riskTier: "high",
  undoable: false,
  async run(input, ctx) {
    assertReachesBuyers(await ownedAsset(ctx, input.assetId), "delete");
    await lockAssets(ctx, [input.assetId]);
    // Read again under the lock: someone may have just replaced or deleted it.
    const asset = await ownedAsset(ctx, input.assetId);
    const grants = await grantsOf(ctx, asset.id);

    // The row stays while a buyer's record points at it (`lib/commerce/removed-files.ts`).
    if (grants.all === 0) {
      await ctx.db.delete(digitalAssets).where(eq(digitalAssets.id, asset.id));
    } else {
      await ctx.db.delete(productDigitalAssets).where(eq(productDigitalAssets.assetId, asset.id));
      await ctx.db
        .update(digitalAssets)
        .set({ storagePath: removedPath(asset.id), updatedAt: new Date() })
        .where(eq(digitalAssets.id, asset.id));
    }

    /**
     * The object is removed only after the transaction commits. Storage cannot
     * be rolled back, so deleting inline would destroy the file even when the
     * action fails — and a dry run would delete it while reporting that it
     * changed nothing.
     */
    ctx.effect(`delete ${asset.storagePath} from storage`, async () => {
      await deleteFile(PRIVATE_BUCKET, asset.storagePath);
    });

    ctx.recordDiff({
      entity: "digitalAsset",
      entityId: String(asset.id),
      path: "deleted",
      before: asset.fileName,
      after: null,
    });

    return {
      deleted: true,
      id: asset.id,
      /** Stated back, because it is the consequence a merchant most needs to see. */
      activeGrantsBroken: grants.active,
    };
  },
});

export const replaceDigitalFile = defineAction({
  id: "delivery.replaceFile",
  description:
    "Replace a file being sold with a newer one. Upload the new file first and pass its id as newAssetId. " +
    "Every product keeps delivering the file under its old id, and **past buyers get the new version from the " +
    "link they already have**; nobody is emailed, and their download limits stay as they are. The old file is " +
    "deleted. Also puts a file back for the buyers of one that was deleted.",
  input: z
    .object({
      assetId: z.number().int().positive(),
      /** The upload that takes its place. It stops being a file of its own. */
      newAssetId: z.number().int().positive(),
    })
    .strict(),
  permission: "catalog.write",
  /** Irreversible, and it changes what people who already paid are given. */
  riskTier: "high",
  undoable: false,
  async run(input, ctx) {
    if (input.assetId === input.newAssetId) throw badRequest("The new file must be a different upload.");
    assertReachesBuyers(await ownedAsset(ctx, input.assetId, { removedToo: true }), "replace");
    await ownedAsset(ctx, input.newAssetId);
    await lockAssets(ctx, [input.assetId, input.newAssetId]);
    const asset = await ownedAsset(ctx, input.assetId, { removedToo: true });
    const upload = await ownedAsset(ctx, input.newAssetId);

    const [attached] = await ctx.db
      .select({ id: productDigitalAssets.id })
      .from(productDigitalAssets)
      .where(eq(productDigitalAssets.assetId, upload.id))
      .limit(1);
    if (attached || (await grantsOf(ctx, upload.id)).all > 0) {
      throw conflict("That file is already being sold as a file of its own. Upload the new version separately.");
    }

    // First: a stored file belongs to one row.
    await ctx.db.delete(digitalAssets).where(eq(digitalAssets.id, upload.id));
    const [row] = await ctx.db
      .update(digitalAssets)
      .set({
        storagePath: upload.storagePath,
        fileName: upload.fileName,
        contentType: upload.contentType,
        sizeBytes: upload.sizeBytes,
        updatedAt: new Date(),
      })
      .where(eq(digitalAssets.id, asset.id))
      .returning();

    // After the commit, for the reason `deleteAsset` gives.
    if (!isRemoved(asset)) {
      ctx.effect(`delete ${asset.storagePath} from storage`, async () => {
        await deleteFile(PRIVATE_BUCKET, asset.storagePath);
      });
    }
    ctx.recordDiff({
      entity: "digitalAsset",
      entityId: String(asset.id),
      path: "file",
      before: { fileName: asset.fileName, sizeBytes: asset.sizeBytes },
      after: { fileName: row.fileName, sizeBytes: row.sizeBytes },
    });
    return {
      id: row.id,
      fileName: row.fileName,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      updatedAt: row.updatedAt.toISOString(),
      /** Purchases whose link now gives the new file. */
      activeGrants: (await grantsOf(ctx, row.id)).active,
    };
  },
});

// ---------------------------------------------------------------------------
// Download policy
// ---------------------------------------------------------------------------

export const setDownloadPolicy = defineAction({
  id: "delivery.setDownloadPolicy",
  description:
    "Set how many times a buyer may download this product's files and for how long. Null for " +
    "either means unlimited. Applies to future orders — it does not retroactively tighten " +
    "downloads already granted.",
  input: z
    .object({
      productId: z.number().int().positive(),
      downloadLimit: z.number().int().positive().nullable(),
      downloadExpiryDays: z.number().int().positive().nullable(),
    })
    .strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  /**
   * Both fields are required on every call but only changed ones are recorded,
   * so the unchanged one is taken from the original input — where "unchanged"
   * means the value it still holds.
   */
  inverse: patchInverse({
    actionId: "delivery.setDownloadPolicy",
    idField: "productId",
    carryFromInput: ["downloadLimit", "downloadExpiryDays"],
  }),
  async run(input, ctx) {
    const product = await ownedProduct(ctx, input.productId);

    const [before] = await ctx.db
      .select({
        downloadLimit: products.downloadLimit,
        downloadExpiryDays: products.downloadExpiryDays,
      })
      .from(products)
      .where(eq(products.id, product.id))
      .limit(1);

    const [row] = await ctx.db
      .update(products)
      .set({
        downloadLimit: input.downloadLimit,
        downloadExpiryDays: input.downloadExpiryDays,
        updatedAt: new Date(),
      })
      .where(eq(products.id, product.id))
      .returning();

    for (const key of ["downloadLimit", "downloadExpiryDays"] as const) {
      if (before?.[key] !== row[key]) {
        ctx.recordDiff({
          entity: "product",
          entityId: String(product.id),
          path: key,
          before: before?.[key] ?? null,
          after: row[key],
        });
      }
    }
    return { productId: product.id, downloadLimit: row.downloadLimit, downloadExpiryDays: row.downloadExpiryDays };
  },
});

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

async function ownedGrant(ctx: ActionContext, grantId: number) {
  if (!ctx.actor.orgId) throw notFound("Download");
  const [row] = await ctx.db
    .select({ grant: downloadGrants })
    .from(downloadGrants)
    .innerJoin(digitalAssets, eq(digitalAssets.id, downloadGrants.assetId))
    .innerJoin(orders, eq(orders.id, downloadGrants.orderId))
    // The grant belongs to an order, and the order to a store: a member scoped
    // to one store cannot revoke or reissue another store's buyers' downloads.
    .where(
      and(
        eq(downloadGrants.id, grantId),
        eq(digitalAssets.orgId, ctx.actor.orgId),
        siteScope(ctx.actor.orgId, orders.siteId),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Download");
  return row.grant;
}

export const reissueDownload = defineAction({
  id: "delivery.reissueDownload",
  description:
    "Give a buyer their download back — reset the counter, extend the expiry, or un-revoke it. " +
    "The everyday support fix for someone who lost the file or hit their limit legitimately.",
  input: z
    .object({
      grantId: z.number().int().positive(),
      /** Reset the used count to zero. */
      resetCount: z.boolean().default(true),
      /** Push expiry this many days from now. Omit to leave it alone. */
      extendDays: z.number().int().positive().max(3650).optional(),
      /** Lift a revocation — for a refund that was reversed, say. */
      unrevoke: z.boolean().default(false),
    })
    .strict(),
  permission: "commerce.write",
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    const grant = await ownedGrant(ctx, input.grantId);

    const patch: Record<string, unknown> = {};
    if (input.resetCount) patch.downloadCount = 0;
    if (input.extendDays != null) patch.expiresAt = expiryFor(input.extendDays);
    if (input.unrevoke) {
      patch.revokedAt = null;
      patch.revokedReason = null;
    }
    if (Object.keys(patch).length === 0) throw badRequest("No changes supplied");

    const [row] = await ctx.db
      .update(downloadGrants)
      .set(patch)
      .where(eq(downloadGrants.id, grant.id))
      .returning();

    for (const key of Object.keys(patch)) {
      ctx.recordDiff({
        entity: "downloadGrant",
        entityId: String(grant.id),
        path: key,
        before: (grant as unknown as Record<string, unknown>)[key] ?? null,
        after: (row as unknown as Record<string, unknown>)[key] ?? null,
      });
    }

    return {
      grantId: row.id,
      downloadCount: row.downloadCount,
      downloadLimit: row.downloadLimit,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revoked: row.revokedAt != null,
    };
  },
});

export const revokeDownload = defineAction({
  id: "delivery.revokeDownload",
  description:
    "Withdraw a buyer's access to a file. Used for fraud and chargebacks; a refund revokes its " +
    "own downloads automatically. The record of what was bought and downloaded is kept.",
  input: z
    .object({
      grantId: z.number().int().positive(),
      reason: z.string().min(1).max(500),
    })
    .strict(),
  permission: "commerce.write",
  riskTier: "medium",
  undoable: true,
  /**
   * Lifting the revocation is the exact inverse — and only that. `resetCount`
   * is false because revoking never touched the counter, and an undo that
   * quietly handed back a fresh set of downloads would give the buyer more than
   * they had before it.
   */
  inverse: (recorded) => {
    const grantId = (recorded.input as { grantId?: number } | null)?.grantId;
    if (typeof grantId !== "number") return null;
    return {
      actionId: "delivery.reissueDownload",
      input: { grantId, resetCount: false, unrevoke: true },
    };
  },
  async run(input, ctx) {
    const grant = await ownedGrant(ctx, input.grantId);
    if (grant.revokedAt != null) throw conflict("That download is already revoked");

    const revokedAt = new Date();
    await ctx.db
      .update(downloadGrants)
      .set({ revokedAt, revokedReason: input.reason })
      .where(eq(downloadGrants.id, grant.id));

    /**
     * The recorded `after` is the timestamp, not the reason. It read
     * `after: input.reason` on a path called `revokedAt` until undo was built,
     * which made the field's own history unreadable — and made every undo of it
     * look like a conflict, since what is actually in the column is a time.
     */
    ctx.recordDiff({
      entity: "downloadGrant",
      entityId: String(grant.id),
      path: "revokedAt",
      before: null,
      after: revokedAt.toISOString(),
    });
    ctx.recordDiff({
      entity: "downloadGrant",
      entityId: String(grant.id),
      path: "revokedReason",
      before: null,
      after: input.reason,
    });
    return { grantId: grant.id, revoked: true };
  },
});

// ---------------------------------------------------------------------------
// Licence keys
// ---------------------------------------------------------------------------

export const addLicenceKeys = defineAction({
  id: "delivery.addLicenceKeys",
  description:
    "Add licence keys to a product's pool. **Markii never generates keys** — a key it invented " +
    "would not validate against your software. Supply keys your own system issued; each sale " +
    "claims one. If the pool runs out the product still sells, and orders already owed a key get " +
    "the next ones loaded, oldest first, with an email to each customer.",
  input: z
    .object({
      productId: z.number().int().positive(),
      variantId: z.number().int().positive().nullish(),
      keys: z.array(z.string().min(1).max(500)).min(1).max(10_000),
    })
    .strict(),
  permission: "catalog.write",
  riskTier: "medium",
  undoable: false,
  /** The keys are the product. An audit row holding them is a list of stock to steal. */
  redactInput: (input) => ({
    productId: input.productId,
    variantId: input.variantId ?? null,
    keys: `[${input.keys.length} key(s) redacted]`,
  }),
  async run(input, ctx) {
    const product = await ownedProduct(ctx, input.productId);
    if (!ctx.actor.orgId) throw notFound("Product");
    if (input.variantId != null) {
      const [variant] = await ctx.db
        .select({ id: variants.id })
        .from(variants)
        .where(and(eq(variants.id, input.variantId), eq(variants.productId, product.id)))
        .limit(1);
      // Keys for another product's variant could never be claimed by a sale.
      if (!variant) throw badRequest("That variant does not belong to this product");
    }

    // Duplicates within one submission would silently become one key, leaving
    // the merchant believing they loaded more stock than they did.
    const unique = [...new Set(input.keys.map((k) => k.trim()).filter(Boolean))];
    if (unique.length === 0) throw badRequest("No usable keys supplied");

    await lockKeyPool(ctx.db, product.id);
    const inserted = await ctx.db
      .insert(licenceKeys)
      .values(
        unique.map((key) => ({
          orgId: ctx.actor.orgId as string,
          productId: product.id,
          variantId: input.variantId ?? null,
          key,
        })),
      )
      // A re-submitted CSV must not double the pool.
      .onConflictDoNothing({ target: [licenceKeys.orgId, licenceKeys.key] })
      .returning({ id: licenceKeys.id });
    const settled = await giveOwedKeys(ctx, product.id);

    ctx.recordDiff({
      entity: "product",
      entityId: String(product.id),
      path: "licenceKeys",
      before: null,
      after: `+${inserted.length}`,
    });

    return {
      productId: product.id,
      added: inserted.length,
      /** Submitted but already present — reported, not silently absorbed. */
      duplicatesIgnored: unique.length - inserted.length,
      /** Keys still unclaimed, so an exhausted pool is visible before it bites. */
      available: await availableKeys(ctx.db, product.id),
      /** Orders that were waiting for a key and now have one. */
      ordersGivenKeys: settled.map((s) => s.orderId),
    };
  },
});

/** Orders waiting for this product's keys get the free ones, and their customers an email once this commits. */
async function giveOwedKeys(ctx: ActionContext, productId: number) {
  const settled = await settleOwedKeys(ctx.db, productId);
  if (settled.length > 0) {
    ctx.effect(`email licence keys to ${settled.length} order(s) that were owed them`, () =>
      sendOwedKeys(settled.map((s) => s.orderId)),
    );
  }
  return settled;
}

export const resellLicenceKey = defineAction({
  id: "delivery.resellLicenceKey",
  description:
    "Put a licence key that a refund or cancellation took back on sale again. The next buyer gets it, or an order " +
    "still owed one, so do this only once the key has been switched off in your own software: the first customer has seen it.",
  input: z.object({ licenceKeyId: z.number().int().positive() }).strict(),
  permission: "commerce.write",
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Licence key");
    const [found] = await ctx.db
      .select({ id: licenceKeys.id, productId: licenceKeys.productId })
      .from(licenceKeys)
      .innerJoin(products, eq(products.id, licenceKeys.productId))
      .where(and(eq(licenceKeys.id, input.licenceKeyId), siteScope(ctx.actor.orgId, products.siteId)))
      .limit(1);
    if (!found) throw notFound("Licence key");
    await lockKeyPool(ctx.db, found.productId);
    const [key] = await ctx.db.select().from(licenceKeys).where(eq(licenceKeys.id, found.id)).for("update");
    if (!key?.revokedAt) throw conflict("Only a key taken back by a refund or cancellation can go back on sale");

    if (key.orderId !== null) {
      await ctx.db.insert(orderEvents).values({
        orderId: key.orderId,
        type: "note",
        message: "Put a licence key this order gave back on sale again.",
        data: { licenceKeyId: key.id },
        visibility: "internal",
        actorType: ctx.actor.type,
        actorId: ctx.actor.id,
        invocationId: ctx.invocationId,
      });
    }
    await ctx.db
      .update(licenceKeys)
      .set({ orderId: null, orderLineId: null, customerId: null, assignedAt: null, revokedAt: null })
      .where(eq(licenceKeys.id, key.id));
    const settled = await giveOwedKeys(ctx, key.productId);
    ctx.recordDiff({ entity: "licenceKey", entityId: String(key.id), path: "revokedAt", before: key.revokedAt.toISOString(), after: null });
    return {
      licenceKeyId: key.id,
      productId: key.productId,
      available: await availableKeys(ctx.db, key.productId),
      ordersGivenKeys: settled.map((s) => s.orderId),
    };
  },
});

export const markOwedKeysSent = defineAction({
  id: "delivery.markOwedKeysSent",
  description:
    "Stop an order waiting for licence keys, because you sent the customer theirs yourself. Markii will not give it any more. " +
    "Nothing is sent to the customer.",
  input: z.object({ orderId: orderIdInput }).strict(),
  permission: "commerce.write",
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Order");
    const [order] = await ctx.db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, input.orderId), siteScope(ctx.actor.orgId, orders.siteId)))
      .for("update");
    if (!order) throw notFound("Order");
    const owed = await ctx.db.delete(owedLicenceKeys).where(eq(owedLicenceKeys.orderId, order.id)).returning({ units: owedLicenceKeys.units });
    const units = owed.reduce((n, o) => n + o.units, 0);
    if (units === 0) throw conflict("This order is not owed any licence keys");
    await ctx.db.insert(orderEvents).values({
      orderId: order.id,
      type: "note",
      message: `Marked ${units} owed licence ${units === 1 ? "key" : "keys"} as sent by you.`,
      data: { licenceKeysMarkedSent: units },
      visibility: "internal",
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
      invocationId: ctx.invocationId,
    });
    ctx.recordDiff({ entity: "order", entityId: String(order.id), path: "licenceKeysOwed", before: units, after: 0 });
    return { orderId: order.id, markedSent: units };
  },
});
