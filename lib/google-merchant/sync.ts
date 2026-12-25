import { GoogleRefusal, KEY_REFUSED, type MerchantClient } from "./client";
import { productOffer, skipReason, type OfferProduct } from "./offers";

/** Products per request to Markii: enough to be quick, few enough to finish well inside its time limit. */
export const SYNC_PAGE = 200;
/** Google counts requests per minute; ten at a time is brisk without being a burst. */
const AT_ONCE = 10;
/** Past this the page ends early and the next one picks up where it stopped. */
const PAGE_BUDGET_MS = 60_000;
const PROBLEMS_SHOWN = 10;

export type FeedProduct = OfferProduct & { store: { url: string; language: string } };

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
  /** The last product dealt with. Null when nothing was. */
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

  for (let i = 0; i < rows.length; i += AT_ONCE) {
    if (i > 0 && now() - start > PAGE_BUDGET_MS) break;
    const batch = rows.slice(i, i + AT_ONCE);
    const results = await Promise.all(
      batch.map(async (p) => {
        const reason = skipReason(p);
        if (reason) return { p, reason };
        try {
          await client.insert(dataSource, productOffer(p, p.store));
          return { p, ok: true };
        } catch (e) {
          return { p, error: e instanceof GoogleRefusal ? e : new GoogleRefusal(e instanceof Error ? e.message : String(e), null) };
        }
      }),
    );

    // The run itself was refused: this batch is not counted, and continuing sends it again.
    const fatal = results.find((r) => r.error && !r.error.aboutOneProduct)?.error;
    if (fatal) {
      out.stopped = stopReason(fatal);
      out.retrySoon = retriesSoon(fatal);
      out.listGone = fatal.status === 404;
      break;
    }
    for (const r of results) {
      if (r.reason) skipped.set(r.reason, (skipped.get(r.reason) ?? 0) + 1);
      else if (r.ok) out.synced++;
      else {
        out.failed++;
        if (out.problems.length < PROBLEMS_SHOWN) out.problems.push({ productId: r.p.id, name: r.p.name, message: r.error!.message });
      }
    }
    out.through = batch[batch.length - 1].id;
  }
  out.skipped = [...skipped].map(([reason, count]) => ({ reason, count }));
  return out;
}
