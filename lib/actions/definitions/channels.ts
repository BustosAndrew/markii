import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { notFound } from "../../api";
import { channelFeeds, FEED_CHANNELS, sites } from "../../db";
import { FEEDS } from "../../channels/feeds";
import { storefrontUrl } from "../../queries";
import { ownSites } from "../../tenancy";
import { defineAction } from "../registry";

/**
 * Product files for shopping sites (D160). One switch: the file exists or answers
 * 404. It holds only what the store's own pages already show, so turning one on
 * publishes nothing new, and the other site does nothing until a person gives
 * it the address.
 */
export const setFeed = defineAction({
  id: "channels.setFeed",
  description:
    "Turn a store's product file for a shopping site on or off: microsoft (Merchant Center), meta (Facebook and Instagram) or " +
    "chatgpt. Answers with the address to give that site. Turned off, the address stops working and the site drops the " +
    "products after its next download. Google is separate: see integrations.connect.",
  input: z.object({ siteId: z.number().int().positive(), channel: z.enum(FEED_CHANNELS), enabled: z.boolean() }).strict(),
  permission: "catalog.write",
  riskTier: "medium",
  undoable: true,
  inverse: (r) => {
    const input = r.input as { siteId: number; channel: string; enabled: boolean };
    const d = r.diff.find((x) => x.path === "enabled");
    if (!d) return null;
    return { actionId: "channels.setFeed", input: { ...input, enabled: d.before as boolean } };
  },
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Site");
    const [site] = await ctx.db
      .select()
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(ctx.actor.orgId)))
      .limit(1);
    if (!site) throw notFound("Site");
    const which = and(eq(channelFeeds.siteId, site.id), eq(channelFeeds.channel, input.channel));
    const [existing] = await ctx.db.select({ id: channelFeeds.id }).from(channelFeeds).where(which).limit(1);
    if (Boolean(existing) !== input.enabled) {
      if (input.enabled) await ctx.db.insert(channelFeeds).values({ siteId: site.id, channel: input.channel }).onConflictDoNothing();
      else await ctx.db.delete(channelFeeds).where(which);
      ctx.recordDiff({
        entity: "channel",
        entityId: `${site.id}:${input.channel}`,
        path: "enabled",
        before: Boolean(existing),
        after: input.enabled,
      });
    }
    return {
      siteId: site.id,
      channel: input.channel,
      enabled: input.enabled,
      url: input.enabled ? `${storefrontUrl(site)}/feeds/${FEEDS[input.channel].file}` : null,
    };
  },
});
