import { inArray, sql } from "drizzle-orm";
import { actionInvocations, db, digitalAssets, fileUploads, organizations, themeListingVersions, type DbHandle } from "../db";
import { mapLimit } from "../importer";
import { PRIVATE_BUCKET, PUBLIC_BUCKET, deleteFiles, fileInfo, isStorageConfigured, listFiles, type Bucket, type StoredFile } from "./blob";

/**
 * Deletes stored files nothing uses any more (§25, D71).
 *
 * Nothing removes a photo from storage when it is taken off a product, and an
 * export stays after its link has died. Deleting at that moment would be wrong —
 * the same address can be on another product, in a saved design version, or
 * wanted back by an undo — so this looks at everything at once, nightly.
 *
 * **A wrong deletion cannot be undone, so every doubt keeps the file**: a path
 * whose shape it does not know, a folder of an organization this database does
 * not have (another deployment may share the store), and any photo whose id
 * appears anywhere in any table, whether or not that is a use of it. If the
 * database cannot be read, nothing is deleted.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A photo stays this long after it was uploaded, and after the last recorded change that names it, so an undo finds it. */
export const PHOTO_KEEP_DAYS = 30;
/** Exports and uploads on their way in. No link to one outlives a day (`STORE_EXPORT_FILE_TTL_SECONDS`). */
export const TEMPORARY_KEEP_DAYS = 2;
/** Documents given to an agent (D176), counted from when they were attached. The chat that mentions one does not keep it. */
export const DOCUMENT_KEEP_DAYS = 30;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SHA256 = "[0-9a-f]{64}";
/** Every photo's name is one of these: `POST /api/uploads`, an import, a theme's images, a store import. */
const PHOTO_ID = `${SHA256}|${UUID}`;
const PHOTO_PATH = new RegExp(`^(?:(?:product-photos|theme-assets)/)?(${PHOTO_ID})(?:\\.[a-z0-9]+)?$`);
const TEMPORARY = /^(theme-exports|next-exports|store-exports|theme-imports)\/./;
const AGENT_DOCUMENT = new RegExp(`^agent-documents/[^/]+/${UUID}\\.[a-z]+(?:\\.json)?$`);

export type StoredKind =
  /** In use when its id is named anywhere in the database. */
  | { kind: "photo"; id: string }
  /** In use when a row holds exactly this path. */
  | { kind: "owned" }
  /** Never in use for long. */
  | { kind: "temporary" }
  /** Kept for its own number of days, whatever names it. */
  | { kind: "document" }
  | { kind: "unknown" };

/** What a stored file is, from its path. **A new kind of stored file is added here**, or it is kept for good. */
export function kindOf(bucket: Bucket, path: string): StoredKind {
  const rest = path.slice(path.indexOf("/") + 1);
  if (rest === path) return { kind: "unknown" };
  if (bucket === PUBLIC_BUCKET) {
    const id = PHOTO_PATH.exec(rest)?.[1];
    return id ? { kind: "photo", id } : { kind: "unknown" };
  }
  if (/^(files|marketplace)\/./.test(rest)) return { kind: "owned" };
  if (AGENT_DOCUMENT.test(rest)) return { kind: "document" };
  return TEMPORARY.test(rest) ? { kind: "temporary" } : { kind: "unknown" };
}

/** Tables that cannot make a photo used. Every other one is searched, a new one included. */
const NOT_SEARCHED = [
  "agent_traffic", // Visits. Someone having seen a page is not the page using a photo.
  "stripe_webhook_events", // Stripe's messages.
  "rate_limit_counters", // Counts under a hash.
];

/**
 * Which of these photo ids appear anywhere in the database.
 *
 * Every column of every table, rather than a list of the places a photo can
 * be: that list is long (designs, saved versions, custom CSS, posts, carts…)
 * and the one somebody forgets to extend deletes merchants' photos. The audit
 * log counts only while it is recent, or a photo once used would stay for good.
 */
async function photosInUse(tx: DbHandle, ids: string[], auditSince: Date): Promise<Set<string>> {
  const used = new Set<string>();
  // As text: the driver would otherwise encode a string sent as jsonb a second time.
  const wanted = sql`select jsonb_array_elements_text(${JSON.stringify([...new Set(ids)])}::text::jsonb)`;
  const tables = await tx.execute<{ name: string }>(sql`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')`);
  for (const { name } of tables) {
    if (NOT_SEARCHED.includes(name)) continue;
    const recent = name === "action_invocations" ? sql`and t.${sql.identifier(actionInvocations.occurredAt.name)} >= ${auditSince.toISOString()}::timestamptz` : sql``;
    const found = await tx.execute<{ id: string }>(sql`
      select distinct lower(m[1]) as id
      from ${sql.identifier("public")}.${sql.identifier(name)} t, regexp_matches(t::text, ${`(${PHOTO_ID})`}, 'gi') m
      where lower(m[1]) in (${wanted}) ${recent}`);
    for (const { id } of found) used.add(id);
  }
  return used;
}

async function pathsInUse(tx: DbHandle, paths: string[]): Promise<Set<string>> {
  const rows = [
    ...(await tx.select({ path: digitalAssets.storagePath }).from(digitalAssets).where(inArray(digitalAssets.storagePath, paths))),
    ...(await tx.select({ path: fileUploads.storagePath }).from(fileUploads).where(inArray(fileUploads.storagePath, paths))),
    ...(await tx.select({ path: themeListingVersions.packagePath }).from(themeListingVersions).where(inArray(themeListingVersions.packagePath, paths))),
  ];
  return new Set(rows.map((r) => r.path));
}

const orgOf = (path: string) => path.slice(0, path.indexOf("/"));

/** The files among these that nothing uses. */
async function unused(bucket: Bucket, files: StoredFile[], auditSince: Date, now: Date) {
  const kinds = new Map(files.map((f) => [f.path, kindOf(bucket, f.path)]));
  const known = files.filter((f) => kinds.get(f.path)!.kind !== "unknown");
  if (known.length === 0) return { idle: [], unrecognized: files.length };
  /** One moment for every table: a file moving from one to another between two reads would look unused in both. */
  return db.transaction(
    async (tx) => {
      const orgIds = [...new Set(known.map((f) => orgOf(f.path)))];
      const orgs = new Set((await tx.select({ id: organizations.id }).from(organizations).where(inArray(organizations.id, orgIds))).map((o) => o.id));
      const ours = known.filter((f) => orgs.has(orgOf(f.path)));
      const photoIds = ours.flatMap((f) => {
        const k = kinds.get(f.path)!;
        return k.kind === "photo" ? [k.id] : [];
      });
      const owned = ours.filter((f) => kinds.get(f.path)!.kind === "owned").map((f) => f.path);
      const usedPhotos = photoIds.length ? await photosInUse(tx, photoIds, auditSince) : new Set<string>();
      const usedPaths = owned.length ? await pathsInUse(tx, owned) : new Set<string>();
      const idle = ours.filter((f) => {
        const k = kinds.get(f.path)!;
        if (k.kind === "document") return f.uploadedAt.getTime() < now.getTime() - DOCUMENT_KEEP_DAYS * DAY_MS;
        return k.kind === "photo" ? !usedPhotos.has(k.id) : !usedPaths.has(f.path);
      });
      return { idle, unrecognized: files.length - ours.length };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export type StorageCleanup = {
  bucket: Bucket;
  /** Files old enough to be looked at. */
  checked: number;
  deleted: number;
  bytes: number;
  /** Old files left alone because their path or organization is not one this deployment knows. */
  unrecognized: number;
  /** False when the time ran out or something failed; the next night starts again. */
  finished: boolean;
  problem?: string;
};

/** How many files are looked up at once: each lookup reads the whole database, so few and large. */
const BATCH = 20_000;

async function cleanBucket(
  bucket: Bucket,
  now: Date,
  opts: { orgId?: string; dryRun: boolean; deadline: number },
): Promise<StorageCleanup> {
  const result: StorageCleanup = { bucket, checked: 0, deleted: 0, bytes: 0, unrecognized: 0, finished: false };
  const cutoff = new Date(now.getTime() - (bucket === PUBLIC_BUCKET ? PHOTO_KEEP_DAYS : TEMPORARY_KEEP_DAYS) * DAY_MS);
  const auditSince = new Date(now.getTime() - PHOTO_KEEP_DAYS * DAY_MS);
  try {
    let cursor: string | undefined;
    do {
      const batch: StoredFile[] = [];
      do {
        const page = await listFiles(bucket, { folder: opts.orgId && `${opts.orgId}/`, cursor });
        batch.push(...page.files.filter((f) => f.uploadedAt < cutoff));
        cursor = page.cursor;
      } while (cursor && batch.length < BATCH && Date.now() < opts.deadline);
      if (batch.length === 0) continue;

      const { idle, unrecognized } = await unused(bucket, batch, auditSince, now);
      result.checked += batch.length;
      result.unrecognized += unrecognized;
      for (let i = 0; i < idle.length; i += 200) {
        if (Date.now() >= opts.deadline) return result;
        const group = idle.slice(i, i + 200);
        /**
         * Asked again just before deleting: an import or a theme can store the
         * same photo at the same address at any moment, which makes it new.
         */
        const still = opts.dryRun
          ? group
          : (await mapLimit(group, 8, async (f) => {
              const info = await fileInfo(bucket, f.path);
              return info.ok && info.uploadedAt < cutoff ? f : null;
            })).filter((f): f is StoredFile => f !== null);
        if (!opts.dryRun && still.length > 0) await deleteFiles(bucket, still.map((f) => f.path));
        result.deleted += still.length;
        result.bytes += still.reduce((n, f) => n + f.bytes, 0);
      }
    } while (cursor && Date.now() < opts.deadline);
    result.finished = !cursor;
  } catch (e) {
    console.error(`[storage] cleaning the ${bucket} store failed`, e);
    result.problem = e instanceof Error ? e.message : String(e);
  }
  return result;
}

/**
 * Both stores, one after the other. `dryRun` reports what would go and deletes
 * nothing; `orgId` looks at one organization's folder only.
 */
export async function cleanStorage(now = new Date(), opts: { orgId?: string; dryRun?: boolean; budgetMs?: number } = {}): Promise<StorageCleanup[]> {
  const deadline = Date.now() + (opts.budgetMs ?? 200_000);
  const results: StorageCleanup[] = [];
  for (const bucket of [PRIVATE_BUCKET, PUBLIC_BUCKET] as const) {
    if (isStorageConfigured(bucket)) results.push(await cleanBucket(bucket, now, { orgId: opts.orgId, dryRun: opts.dryRun ?? false, deadline }));
  }
  return results;
}
