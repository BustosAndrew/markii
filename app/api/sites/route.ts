import { and, asc, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { badRequest, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { db, sites, type Site } from "@/lib/db";
import { serializeSite, serializeSites } from "@/lib/queries";
import { ownSitesForStaff } from "@/lib/tenancy";
import { assertNoRedirectedSiteFields, siteCreateSchema } from "@/lib/validation";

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

/** `POST /api/sites` — delegates to `sites.create` (§22 rule 1). */
export const POST = orgHandler(
  async (req, { session }) => {
    const body = await req.json();
    // A payout address and a custom domain each have an action of their own;
    // refused by name here, because the parse below would drop them silently.
    assertNoRedirectedSiteFields(body);
    const outcome = await invokeAction<Site>("sites.create", siteCreateSchema.parse(body), {
      actor: session.actor,
    });
    return NextResponse.json(await serializeSite(outcome.result!), { status: 201 });
  },
  { permission: "cms.write", orgWide: true },
);
