import "server-only";

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { notFound } from "../../api";
import { postStatus } from "../../blog/rules";
import { blogPosts, db, shippingRates, shippingZones, siteForms, taxSettings } from "../../db";

/**
 * What the brand agent proposes beside products (D172), as the store has it now:
 * without these it could only guess a form's address or a zone's number.
 */
export async function storeContent(siteId: number) {
  const [forms, posts, zones, [tax]] = await Promise.all([
    db
      .select({ id: siteForms.id, name: siteForms.name, handle: siteForms.handle, notifyEmail: siteForms.notifyEmail })
      .from(siteForms)
      .where(eq(siteForms.siteId, siteId))
      .orderBy(asc(siteForms.id)),
    db
      .select({ id: blogPosts.id, title: blogPosts.title, handle: blogPosts.handle, publishedAt: blogPosts.publishedAt })
      .from(blogPosts)
      .where(eq(blogPosts.siteId, siteId))
      .orderBy(desc(blogPosts.id))
      .limit(50),
    db
      .select({ id: shippingZones.id, name: shippingZones.name, countries: shippingZones.countries, provinces: shippingZones.provinces })
      .from(shippingZones)
      .where(eq(shippingZones.siteId, siteId))
      .orderBy(asc(shippingZones.id)),
    db
      .select({ provider: taxSettings.provider, pricesIncludeTax: taxSettings.pricesIncludeTax, manualRates: taxSettings.manualRates })
      .from(taxSettings)
      .where(eq(taxSettings.siteId, siteId))
      .limit(1),
  ]);
  const rates = zones.length
    ? await db
        .select({
          id: shippingRates.id,
          zoneId: shippingRates.zoneId,
          name: shippingRates.name,
          type: shippingRates.type,
          currency: shippingRates.currency,
          priceMinor: shippingRates.priceMinor,
          minSubtotalMinor: shippingRates.minSubtotalMinor,
          maxSubtotalMinor: shippingRates.maxSubtotalMinor,
          minWeightGrams: shippingRates.minWeightGrams,
          maxWeightGrams: shippingRates.maxWeightGrams,
          enabled: shippingRates.enabled,
        })
        .from(shippingRates)
        .where(inArray(shippingRates.zoneId, zones.map((z) => z.id)))
        .orderBy(asc(shippingRates.position), asc(shippingRates.id))
    : [];
  return {
    forms: forms.map((f) => ({ ...f, path: `/forms/${f.handle}` })),
    posts: posts.map(({ publishedAt, ...p }) => ({ ...p, path: `/blog/${p.handle}`, status: postStatus(publishedAt) })),
    deliveryZones: zones.map((z) => ({ ...z, rates: rates.filter((r) => r.zoneId === z.id) })),
    /** Null: the merchant has not decided yet, which charges no tax. */
    tax: tax ?? null,
  };
}

export async function readPost(siteId: number, postId: number) {
  const [post] = await db
    .select()
    .from(blogPosts)
    .where(and(eq(blogPosts.id, postId), eq(blogPosts.siteId, siteId)))
    .limit(1);
  if (!post) throw notFound("Post");
  const { id, handle, title, excerpt, body, coverImage, coverAlt, author, seo, publishedAt } = post;
  return { id, handle, title, excerpt, body, coverImage, coverAlt, author, seo, status: postStatus(publishedAt) };
}
