import { GoogleRefusal, KEY_REFUSED, type MerchantClient } from "./client";
import type { ListedItem, ListedProduct } from "../channels/listing";
import { listable, productOffer, skipReason } from "./offers";

/** Products per request to Markii: enough to be quick, few enough to finish well inside its time limit. */
export const SYNC_PAGE = 200;
/** Google counts requests per minute; ten at a time is brisk without being a burst. */
const AT_ONCE = 10;
/** Past this the page ends early and the next one picks up where it stopped. */
const PAGE_BUDGET_MS = 60_000;
const PROBLEMS_SHOWN = 10;

export type FeedProduct = ListedProduct & { store: { url: string; language: string } };

/** Counted by product, however many sizes and colours each was sent as. */
export type FeedPage = {
  synced: number;
  failed: number;
  /** Left out on purpose, by reason. Not failures: Google would refuse or misread them. */
  skipped: { reason: string; count: number }[];
  /** The first products Google refused, with its own words. */
  problems: { productId: number; name: string; message: string }[];
  /** Why the run stopped early, when Google refused the run rather than a product. */
  stopped: string | null;
  /** The stop clears up by itself, so trying again later is enough. */
  retrySoon: boolean;
  /** The last product dealt with whole. Null when nothing was. */
  through: number | null;
  /** Google no longer has the list Markii was adding to. */
  listGone: boolean;
};

/** Whether the same request may simply work later, with nobody doing anything. */
export function retriesSoon(e: GoogleRefusal): boolean {
  return !e.badKey && (e.status === null || e.status >= 500 || e.status === 429 || e.status === 404);
}

export function stopReason(e: GoogleRefusal): string {
  if (e.badKey) return KEY_REFUSED;
  if (e.status === 429) return "Google is limiting how fast products can be added. Wait a minute, then continue.";
  if (e.status === 404) return "Google no longer has the product list Markii was adding to. Continue to make a new one.";
  if (e.status === null || e.status >= 500) return "Google did not answer. Continue in a few minutes.";
  return `Google refused: ${e.message}`;
}

/** Sends one page, in id order. `rows` must already be sorted by id. */
export async function sendPage(
  client: Pick<MerchantClient, "insert">,
  dataSource: string,
  rows: FeedProduct[],
  now: () => number = Date.now,
): Promise<FeedPage> {
  const out: FeedPage = { synced: 0, failed: 0, skipped: [], problems: [], stopped: null, retrySoon: false, through: null, listGone: false };
  const skipped = new Map<string, number>();
  const start = now();

  /** Every request there is to make. One for a product that is left out too, so it is counted in its turn. */
  const queue = rows.flatMap((p): { p: FeedProduct; item: ListedItem | null; reason: string | null; last: boolean }[] => {
    const reason = skipReason(p);
    if (reason) return [{ p, item: null, reason, last: true }];
    const items = listable(p);
    return items.map((item, i) => ({ p, item, reason: null, last: i === items.length - 1 }));
  });
  /** What Google said about an item of the product being sent. */
  let refused: { name: string; message: string } | null = null;

  for (let i = 0; i < queue.length; i += AT_ONCE) {
    // Never before a whole product is through, or one with very many options would start again each time.
    if (out.through !== null && now() - start > PAGE_BUDGET_MS) break;
    const results = await Promise.all(
      queue.slice(i, i + AT_ONCE).map(async (q) => {
        if (!q.item) return { ...q, error: null };
        try {
          await client.insert(dataSource, productOffer(q.p, q.item, q.p.store));
          return { ...q, error: null };
        } catch (e) {
          return { ...q, error: e instanceof GoogleRefusal ? e : new GoogleRefusal(e instanceof Error ? e.message : String(e), null) };
        }
      }),
    );

    // The run itself was refused: this batch is not counted, and continuing sends its products again.
    const fatal = results.find((r) => r.error && !r.error.aboutOneProduct)?.error;
    if (fatal) {
      out.stopped = stopReason(fatal);
      out.retrySoon = retriesSoon(fatal);
      out.listGone = fatal.status === 404;
      break;
    }
    for (const r of results) {
      if (r.error) refused ??= { name: r.item!.title, message: r.error.message };
      if (!r.last) continue;
      if (r.reason) skipped.set(r.reason, (skipped.get(r.reason) ?? 0) + 1);
      else if (!refused) out.synced++;
      else {
        out.failed++;
        if (out.problems.length < PROBLEMS_SHOWN) out.problems.push({ productId: r.p.id, ...refused });
      }
      refused = null;
      out.through = r.p.id;
    }
  }
  out.skipped = [...skipped].map(([reason, count]) => ({ reason, count }));
  return out;
}
