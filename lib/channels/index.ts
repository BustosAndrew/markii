import "server-only";

import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { accountStanding, storefrontHeld } from "../billing/standing";
import { agentTraffic, apiTokens, channelFeeds, db, FEED_CHANNELS, sites, type FeedChannel, type Organization } from "../db";
import { tokenWorks } from "../auth/token-state";
import { getIntegration, integrationStatus } from "../integrations";
import { railStatus } from "../payments";
import { storefrontUrl } from "../queries";
import { ownSites } from "../tenancy";
import { listedCounts, type ListedCount } from "./catalog";
import { FEEDS, NO_BRAND } from "./feeds";

/**
 * Every way a store's products reach a shopper or an AI assistant, and whether
 * each one works now (D159).
 *
 * **A status is worked out from what is true at the moment of asking, never
 * stored.** Only things that exist are here: x402 is on hold (D87) and is not
 * mentioned, and what Markii cannot do yet is said once, in `not_available`.
 */

export type ChannelStatus =
  /** Working now. */
  | "connected"
  /** Set up; the other side has not collected anything yet. */
  | "waiting"
  /** On, but something the merchant can fix stops it. */
  | "action_required"
  | "not_connected"
  | "not_available";

export type ChannelStore = {
  siteId: number;
  name: string;
  slug: string;
  status: ChannelStatus;
  message: string | null;
  /** The address to open or to give to the other site. */
  url: string | null;
  lastReadAt: string | null;
  /** What the reader called itself. Never proof of who it was. */
  lastReadBy: string | null;
  /** Products in it, and why the others are not. Null where products are not what it carries. */
  products: { listed: number; leftOut: { reason: string; count: number }[] } | null;
};

export type Channel = {
  id: string;
  name: string;
  kind: "document" | "feed" | "payment" | "tool";
  about: string;
  status: ChannelStatus;
  message: string | null;
  /** The dashboard page that sets it up, when it is not set up here. */
  href: string | null;
  /** How the merchant connects the other side, in order. */
  steps: string[];
  docsUrl: string | null;
  /** The `channel` for `channels.setFeed`, when this is one a merchant switches on per store. */
  feed: FeedChannel | null;
  /** Null when it is the same for every store. */
  stores: ChannelStore[] | null;
};

const FEED_TEXT: Record<FeedChannel, Pick<Channel, "name" | "about" | "steps" | "docsUrl">> = {
  microsoft: {
    name: "Microsoft Merchant Center",
    about: "Lists your products in Microsoft's shopping results, including Bing.",
    steps: [
      "Turn it on here and copy the address.",
      "In Microsoft Merchant Center, open your store, choose Create feed, then Automatically download file from URL.",
      "Paste the address and pick a daily download. No user name or password is needed.",
    ],
    docsUrl: "https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_proc_bmc_scheduledownloadfeed",
  },
  meta: {
    name: "Facebook and Instagram",
    about: "Fills your Meta catalog, for shops and ads on Facebook and Instagram.",
    steps: [
      "Turn it on here and copy the address.",
      "In Meta Commerce Manager, open your catalog, add items from a data feed and choose a scheduled feed.",
      "Paste the address and pick a daily or hourly download.",
    ],
    docsUrl: "https://developers.facebook.com/documentation/ads-commerce/catalog/guides/scheduled-feeds",
  },
  chatgpt: {
    name: "ChatGPT shopping",
    about:
      "Gives OpenAI your exact products and prices. ChatGPT can already find your store by searching the web, without this. " +
      "Shopping in ChatGPT is for people in the US for now.",
    steps: [
      "Apply at chatgpt.com/merchants. OpenAI decides which stores it accepts, and there is a waiting list.",
      "Give every product a brand. ChatGPT refuses one without.",
      "Once accepted, turn it on here and give OpenAI's merchant portal the address as a hosted file.",
    ],
    docsUrl: "https://chatgpt.com/merchants",
  },
};

const DOCUMENTS = [
  {
    id: "product_pages",
    name: "Product data on your pages",
    about: "Price, stock, brand and barcode in the form search engines and AI assistants read, on every product page.",
    path: "/sitemap.xml",
    needsDiscovery: false,
  },
  {
    id: "llms_txt",
    name: "llms.txt",
    about: "A plain list of what your store sells, for AI assistants.",
    path: "/llms.txt",
    needsDiscovery: true,
  },
  {
    id: "agent_md",
    name: "agent.md",
    about: "Tells an AI assistant how to search your store and buy from it.",
    path: "/agent.md",
    needsDiscovery: true,
  },
] as const;

/** An assistant that has not read a page in this long is not said to be reading it. */
const READ_DAYS = 90;

/** The worst thing first: a channel is only as well as the store that needs attention. */
function overall(stores: ChannelStore[]): ChannelStatus {
  const order: ChannelStatus[] = ["action_required", "waiting", "connected"];
  return order.find((s) => stores.some((x) => x.status === s)) ?? "not_connected";
}

export async function listChannels(org: Organization): Promise<Channel[]> {
  const held = storefrontHeld(accountStanding(org));
  const [stores, feeds, counts, reads, google, tokens] = await Promise.all([
    db.select().from(sites).where(ownSites(org.id)).orderBy(asc(sites.id)),
    db.select({ feed: channelFeeds }).from(channelFeeds).innerJoin(sites, eq(sites.id, channelFeeds.siteId)).where(ownSites(org.id)),
    listedCounts(org.id),
    lastReads(org.id),
    getIntegration(org.id, "google"),
    db.select({ id: apiTokens.id }).from(apiTokens).where(and(eq(apiTokens.orgId, org.id), tokenWorks())).limit(1),
  ]);
  const rails = await Promise.all(
    stores.map((s) => railStatus({ orgId: org.id, siteWallet: s.walletAddress, enabled: s.paymentProviders })),
  );
  const none: ListedCount = { listed: 0, withoutBrand: 0, leftOut: [] };

  /** Why nobody outside can read a store at all, whatever is switched on. */
  const closed = (s: (typeof stores)[number]): string | null =>
    held ? "Your stores are offline. See Billing." : s.status === "paused" ? "This store is paused." : s.status === "draft" ? "This store is not live yet." : null;
  const base = (s: (typeof stores)[number]) => ({ siteId: s.id, name: s.name, slug: s.slug });

  const documents: Channel[] = DOCUMENTS.map((d) => {
    const rows = stores.map((s): ChannelStore => {
      const off = d.needsDiscovery && !s.agentDiscovery;
      const why = closed(s);
      const read = reads.get(`${s.id}:${d.id}`);
      return {
        ...base(s),
        status: off ? "not_connected" : why ? "action_required" : "connected",
        message: off ? "Switched off in this store's settings." : why,
        url: off || why ? null : `${storefrontUrl(s)}${d.path}`,
        lastReadAt: read?.at ?? null,
        lastReadBy: read?.by ?? null,
        products: null,
      };
    });
    return {
      id: d.id,
      name: d.name,
      kind: "document",
      about: d.about,
      status: overall(rows),
      message: null,
      href: "/dashboard/websites",
      steps: [],
      docsUrl: null,
      feed: null,
      stores: rows,
    };
  });

  const googleState = integrationStatus("google", google) as { status: string; message?: string; lastSyncAt: string | null };
  const googleOn = googleState.status === "connected";
  const googleChannel: Channel = {
    id: "google_merchant",
    name: "Google Merchant Center",
    kind: "feed",
    about: "Lists your products in Google's shopping results. Sent once a day after your first sync.",
    status: !googleOn ? "not_connected" : googleState.message ? "action_required" : googleState.lastSyncAt ? "connected" : "waiting",
    message: googleOn ? (googleState.message ?? (googleState.lastSyncAt ? null : "Connected. Run the first sync to list your products.")) : null,
    href: "/dashboard/integrations",
    steps: [],
    docsUrl: null,
    feed: null,
    stores: googleOn
      ? stores.map((s) => {
          const why = closed(s);
          const c = counts.get(s.id) ?? none;
          return {
            ...base(s),
            status: why ? ("action_required" as const) : googleState.lastSyncAt ? ("connected" as const) : ("waiting" as const),
            message: why,
            url: null,
            lastReadAt: googleState.lastSyncAt,
            lastReadBy: null,
            products: why ? null : { listed: c.listed, leftOut: c.leftOut },
          };
        })
      : null,
  };

  const files: Channel[] = FEED_CHANNELS.map((channel) => {
    const rows = stores.map((s): ChannelStore => {
      const on = feeds.find((f) => f.feed.siteId === s.id && f.feed.channel === channel)?.feed;
      const c = counts.get(s.id) ?? none;
      const unbranded = channel === "chatgpt" ? c.withoutBrand : 0;
      const products = {
        listed: c.listed - unbranded,
        leftOut: [...c.leftOut, ...(unbranded ? [{ reason: NO_BRAND, count: unbranded }] : [])],
      };
      const why = on ? (closed(s) ?? (products.listed === 0 ? "No product in this store can be listed yet." : null)) : null;
      return {
        ...base(s),
        status: !on ? "not_connected" : why ? "action_required" : on.lastReadAt ? "connected" : "waiting",
        message: why ?? (on && !on.lastReadAt ? "Not downloaded yet. Give the other site this address." : null),
        url: on ? `${storefrontUrl(s)}/feeds/${FEEDS[channel].file}` : null,
        lastReadAt: on?.lastReadAt?.toISOString() ?? null,
        lastReadBy: on?.lastReadBy ?? null,
        products,
      };
    });
    return { id: channel, kind: "feed", ...FEED_TEXT[channel], status: overall(rows), message: null, href: null, feed: channel, stores: rows };
  });

  const cardRows = stores.map((s, i): ChannelStore => {
    const card = rails[i].find((r) => r.rail === "stripe")!;
    const why = closed(s) ?? (s.purchasesEnabled ? null : "Buying is switched off for this store.");
    return {
      ...base(s),
      status: !s.paymentProviders.stripe ? "not_connected" : why || !card.available ? "action_required" : "connected",
      message: why ?? (card.available ? null : (card.reason ?? null)),
      url: null,
      lastReadAt: null,
      lastReadBy: null,
      products: null,
    };
  });

  return [
    ...documents,
    googleChannel,
    ...files,
    {
      id: "card",
      name: "Card checkout",
      kind: "payment",
      about: "How shoppers pay, and how an AI assistant pays for its customer in your cart.",
      status: overall(cardRows),
      message: null,
      href: "/dashboard/payments",
      steps: [],
      docsUrl: null,
      feed: null,
      stores: cardRows,
    },
    {
      id: "mcp",
      name: "Your own AI tools (MCP)",
      kind: "tool",
      about: "Lets an AI tool you use, such as Claude Code or Cursor, read and manage your stores with an access token you create.",
      status: tokens.length ? "connected" : "not_connected",
      message: tokens.length ? null : "No access token yet.",
      href: "/dashboard/settings/team",
      steps: [],
      docsUrl: null,
      feed: null,
      stores: null,
    },
    {
      id: "assistant_checkout",
      name: "Checkout inside an AI assistant",
      kind: "tool",
      about: "Paying without leaving the chat. Markii does not offer it. An assistant sends its customer to your own cart instead, or pays there for them.",
      status: "not_available",
      message: null,
      href: null,
      steps: [],
      docsUrl: null,
      feed: null,
      stores: null,
    },
  ];
}

/** When each document was last read by an assistant or search engine Markii recognises, and which. */
async function lastReads(orgId: string): Promise<Map<string, { at: string; by: string }>> {
  const doc = sql<string>`case ${agentTraffic.path} when '/llms.txt' then 'llms_txt' when '/agent.md' then 'agent_md' else 'product_pages' end`;
  const mine = db.select({ id: sites.id }).from(sites).where(ownSites(orgId));
  const rows = await db
    .select({
      siteId: agentTraffic.siteId,
      doc,
      at: sql<string>`max(${agentTraffic.createdAt})`,
      by: sql<string>`(array_agg(${agentTraffic.agentName} order by ${agentTraffic.createdAt} desc))[1]`,
    })
    .from(agentTraffic)
    .where(
      and(
        inArray(agentTraffic.siteId, mine),
        sql`${agentTraffic.createdAt} >= now() - make_interval(days => ${READ_DAYS})`,
        ne(agentTraffic.agentName, "Other"),
        or(isNotNull(agentTraffic.productId), inArray(agentTraffic.path, ["/llms.txt", "/agent.md"])),
      ),
    )
    .groupBy(agentTraffic.siteId, sql`2`);
  return new Map(rows.map((r) => [`${r.siteId}:${r.doc}`, { at: new Date(r.at).toISOString(), by: r.by }]));
}
