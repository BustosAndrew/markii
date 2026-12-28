import { and, eq } from "drizzle-orm";
import { handler, notFound } from "@/lib/api";
import { feedProducts } from "@/lib/channels/catalog";
import { feedByFile, feedFrame, feedItem, FEEDS } from "@/lib/channels/feeds";
import { channelFeeds, db, organizations } from "@/lib/db";
import { loadReadableSite } from "@/lib/storefront/read-api-server";

/**
 * `/feeds/{microsoft.xml|meta.xml|chatgpt.jsonl}` on a storefront host (D160): the
 * product file a shopping site downloads on its own schedule. It answers 404
 * until the merchant turns that channel on, and holds nothing the store's own
 * pages do not show.
 *
 * Written out page by page. **A failure part way breaks the download off** instead
 * of ending it early: a short file looks complete, and the site reading it would
 * take every product missing from it off sale.
 */
export const GET = handler(async (req, { params }) => {
  const { site: slug, file } = await params;
  const channel = feedByFile(file);
  if (!channel) throw notFound("File");
  const { site, rootUrl } = await loadReadableSite(slug);
  const [feed] = await db
    .select({ id: channelFeeds.id })
    .from(channelFeeds)
    .where(and(eq(channelFeeds.siteId, site.id), eq(channelFeeds.channel, channel)))
    .limit(1);
  if (!feed || site.status !== "live") throw notFound("File");

  /** A person opening the link in a browser to look at it is not the channel downloading it. */
  if (req.headers.get("sec-fetch-mode") !== "navigate") {
    await db
      .update(channelFeeds)
      .set({ lastReadAt: new Date(), lastReadBy: (req.headers.get("user-agent") ?? "").slice(0, 200) || null })
      .where(eq(channelFeeds.id, feed.id));
  }

  const [org] = await db.select({ country: organizations.country }).from(organizations).where(eq(organizations.id, site.orgId)).limit(1);
  const store = { name: site.name, url: rootUrl, country: org?.country ?? "US" };
  const { start, end } = feedFrame(channel, store);
  async function* body() {
    yield start;
    for await (const page of feedProducts(site.id)) yield page.map((p) => feedItem(channel!, p, store) ?? "").join("");
    yield end;
  }
  const chunks = body();
  const text = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) controller.close();
        else if (next.value) controller.enqueue(text.encode(next.value));
        else controller.enqueue(new Uint8Array());
      },
      async cancel() {
        await chunks.return(undefined);
      },
    }),
    { headers: { "content-type": FEEDS[channel].type, "cache-control": "no-store", "x-robots-tag": "noindex" } },
  );
});
