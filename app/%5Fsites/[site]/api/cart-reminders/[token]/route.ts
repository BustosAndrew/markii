import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { db, sites } from "@/lib/db";
import { openOptOut, stopCartReminders } from "@/lib/email/cart-reminders";

/**
 * `/_sites/:site/api/cart-reminders/:token` (§24, D150) — stop this store's cart
 * reminders to the address the link was made for.
 *
 * **Only a `POST` does it** (D133): mail scanners open every link. The page's button
 * posts here, and so does the unsubscribe button a mail app shows, which sends
 * `List-Unsubscribe=One-Click` and follows no redirect (RFC 8058), so it gets a
 * plain `200`.
 *
 * It works whatever state the store is in. Being offline is no reason to go on
 * being able to email somebody.
 */
type Params = { site: string; token: string };

/** Relative, so it keeps the host and the language the shopper is on. */
const toPage = (token: string) =>
  new Response(null, {
    status: 303,
    headers: { location: `../../cart-reminders/${encodeURIComponent(token)}`, "cache-control": "no-store, private" },
  });

export const POST = handler(async (req, { params }) => {
  const { site: slug, token } = (await params) as Params;
  const [store] = await db.select({ id: sites.id }).from(sites).where(eq(sites.slug, slug)).limit(1);
  const email = store ? openOptOut(token, store.id) : null;
  const oneClick = (await req.text()).includes("List-Unsubscribe=One-Click");
  if (!store || !email) {
    // The page says what is wrong with the link, to a person.
    if (store && !oneClick) return toPage(token);
    throw notFound("Link");
  }
  await stopCartReminders(store.id, email);
  return oneClick ? NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store, private" } }) : toPage(token);
});

/** Some mail apps open the address instead of posting to it. */
export const GET = handler(async (_req, { params }) => toPage(((await params) as Params).token));
