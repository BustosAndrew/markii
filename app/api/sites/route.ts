import { and, asc, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { badRequest, conflict, pagination, slugify } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { assertGrowthAllowed } from "@/lib/billing/standing-guard";
import { db, DEFAULT_PAYMENT_PROVIDERS, sites } from "@/lib/db";
import { serializeSite, serializeSites } from "@/lib/queries";
import { ownSitesForStaff } from "@/lib/tenancy";
import { assertNoRedirectedSiteFields, isReservedSiteSlug, siteCreateSchema } from "@/lib/validation";

export const GET = orgHandler(async (req, { session, orgId }) => {
  const sp = new URL(req.url).searchParams;
  const { page, limit, offset } = pagination(sp);

  // Org scope first, and unconditionally — every other filter narrows it further.
  const conds: SQL[] = [ownSitesForStaff(orgId, session.storeIds)];
  const q = sp.get("q");
  if (q) conds.push(or(ilike(sites.name, `%${q}%`), ilike(sites.slug, `%${q}%`))!);
  const status = sp.get("status");
  if (status) {
    if (!["draft", "live", "paused"].includes(status)) throw badRequest("invalid status filter");
    conds.push(eq(sites.status, status as "draft" | "live" | "paused"));
  }
  const where = and(...conds);

  const sort = sp.get("sort") ?? "-createdAt";
  const orderBy =
    sort === "name"
      ? asc(sites.name)
      : sort === "createdAt"
        ? asc(sites.createdAt)
        : desc(sites.createdAt);

  const [totalRow] = await db.select({ c: count() }).from(sites).where(where);
  const rows = await db
    .select()
    .from(sites)
    .where(where)
    .orderBy(orderBy)
    .limit(limit)
    .offset(offset);

  return NextResponse.json({
    items: await serializeSites(rows),
    total: Number(totalRow?.c ?? 0),
    page,
    limit,
  });
});

export const POST = orgHandler(
  async (req, { orgId }) => {
    const body = await req.json();
    // Same refusal as PATCH. A payout address is set through the action that
    // demands billing permission and a fresh factor; a custom domain through the
    // one that demands proof of ownership. Neither is a site field.
    assertNoRedirectedSiteFields(body);
    const input = siteCreateSchema.parse(body);
    /** A new storefront is growth on an unpaid plan — the day-7 rung of dunning (D10). */
    await assertGrowthAllowed(orgId, "creating a storefront");
    const slug = input.slug ?? slugify(input.name);
    // A name like "Preview" slugifies onto a reserved Markii host.
    if (isReservedSiteSlug(slug)) throw conflict(`site slug "${slug}" is reserved; choose another`);
    // Site slugs are globally unique (they are subdomains), so this check stays
    // deliberately unscoped — another org holding the slug is still a conflict.
    const [existing] = await db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.slug, slug))
      .limit(1);
    if (existing) throw conflict(`site slug "${slug}" is already taken`);
    const [row] = await db
      .insert(sites)
      // orgId comes from the session, never the request body (§16).
      // Written out so a database without migration 0061 still gets card (D58).
      .values({ ...input, paymentProviders: input.paymentProviders ?? DEFAULT_PAYMENT_PROVIDERS, slug, orgId })
      .returning();
    // No cache invalidation here: a new site cannot carry a custom domain. One is
    // attached afterwards through `domains.connect`, which invalidates its own.
    return NextResponse.json(await serializeSite(row), { status: 201 });
  },
  { permission: "cms.write", orgWide: true },
);
