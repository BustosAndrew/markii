import { not, like } from "drizzle-orm";
import { digitalAssets, type DigitalAsset } from "../db/schema";

/**
 * A sold file the merchant has deleted (§18.8, D146).
 *
 * The file goes and its row stays, because the buyers' download records hang off
 * the row: deleting it used to take away who had bought the file and how often
 * they had downloaded it, and their links answered as if they had never existed.
 * A file nobody was ever given is deleted outright, and leaves nothing here.
 *
 * Such a row says so in the one column that says where the file is, and keeps the
 * size the file had. **Anything that lists, attaches, delivers or adds up files
 * filters on `hasFile`.**
 */
const REMOVED = "removed/";

/** Unique per row, as every storage path must be. No stored file's path starts this way: they start with the organization's id. */
export const removedPath = (assetId: number) => `${REMOVED}${assetId}`;

export const isRemoved = (asset: Pick<DigitalAsset, "storagePath">) => asset.storagePath.startsWith(REMOVED);

/** For a query on `digital_assets`: rows whose file is still there. */
export const hasFile = not(like(digitalAssets.storagePath, `${REMOVED}%`));
