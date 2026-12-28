import "server-only";

import { and, desc, eq, gt, isNull, lt, notInArray, sql, type SQL } from "drizzle-orm";
import { siteHalted } from "../billing/standing-guard";
import { carts, cartLines, checkoutSessions, db, products, sites, variants, type Site } from "../db";
import { translateCartLines } from "../i18n/cart";
import { paymentAccount } from "../payments/accounts";
import { retrievePaymentIntent } from "../payments/stripe-charges";
import { storefrontUrl } from "../queries";
import { sealOptOut } from "./cart-reminders";
import { sendMerchantMail } from "./index";
import { abandonedCart, type AbandonedCartItem } from "./templates";
import { offered } from "../commerce/offered";

/**
 * Abandoned-cart recovery (§24, D27 — "abandoned cart ships free").
 *
 * The engine is trivial; the **selection rules** are the feature, and each one
 * exists to stop a specific way this becomes spam.
 */

/**
 * Long enough that a shopper who wandered off mid-purchase has genuinely
 * stopped, rather than gone to find their card. Mailing someone who is still on
 * the page is the fastest way to make a store look broken.
 */
export const QUIET_FOR_MS = 60 * 60_000;

/**
 * And not older than this. A day-late reminder is unwelcome, but the real reason
 * for a ceiling is the **first run**: without it, switching the feature on would
 * mail every abandoned cart in the table's history at once — the single worst
 * thing that can happen to a sending domain.
 */
export const STALE_AFTER_MS = 24 * 60 * 60_000;

/** Carts taken from one store before the next has its turn, so a busy store cannot use up the run. */
const PER_TURN = 25;

/** Stops before the platform does (the route allows 300 seconds), so a long run can say it did not finish. */
const RUN_BUDGET_MS = 200_000;

export type SweepResult = {
  /** Carts looked at. Those in a store that is not serving are not counted. */
  considered: number;
  sent: number;
  skipped: number;
  failed: number;
  problems: string[];
  /** Said when time ran out with carts left. They are looked at again next hour. */
  unfinished: string | null;
};

type Candidate = {
  cartId: number;
  token: string;
  email: string;
  currency: string;
  language: string | null;
};

/**
 * Carts that have gone quiet and can still be recovered.
 *
 * Every clause is load-bearing:
 * - **`status = 'open'`** — a converted cart was bought, not abandoned;
 * - **an address** — obvious, but it is also the shopper's only act of consent;
 * - **never mailed** — one per cart, ever;
 * - **inside the window** — see the two constants above;
 * - **not expired** — the link in the mail *is* the cart, and a link that
 *   restores nothing is worse than no email at all;
 * - **something in it** — a shopper can enter their address and then remove the
 *   item, and "you left something behind" listing nothing would be absurd.
 */
const quietCarts = (now: Date): SQL =>
  and(
    eq(carts.status, "open"),
    sql`${carts.email} is not null`,
    isNull(carts.abandonedMailSentAt),
    lt(carts.updatedAt, new Date(now.getTime() - QUIET_FOR_MS)),
    gt(carts.updatedAt, new Date(now.getTime() - STALE_AFTER_MS)),
    gt(carts.expiresAt, now),
    sql`exists (select 1 from cart_lines l where l.cart_id = ${carts.id})`,
  )!;

/**
 * Whether the person has something better to go by than this cart (D102). All of
 * it is by account or by email address, because a guest has only the second:
 * - they bought from this store in the last day, from whichever cart;
 * - they became a member of what is in it since they filled it. A renewing
 *   membership is paid for without closing its cart;
 * - they are using another cart now, or were reminded of one in the last day.
 */
function movedOn(siteId: number, now: Date): SQL {
  const dayAgo = new Date(now.getTime() - STALE_AFTER_MS).toISOString();
  const quietSince = new Date(now.getTime() - QUIET_FOR_MS).toISOString();
  const email = sql`lower(${carts.email})`;
  // Two questions rather than one `or`, so each can use its own index.
  const bought = (by: SQL) => sql`exists (select 1 from orders o
    where o.site_id = ${siteId} and o.status = 'success' and o.created_at > ${dayAgo} and ${by})`;
  return sql`(
    ${bought(sql`o.customer_id = ${carts.customerId}`)}
    or ${bought(sql`lower(o.email) = ${email}`)}
    or exists (select 1 from cart_lines l
      join products p on p.id = l.product_id
      join customer_memberships m on m.tier_id = p.grants_tier_id
      join customers c on c.id = m.customer_id
      where l.cart_id = ${carts.id} and c.site_id = ${siteId} and m.revoked_at is null and m.updated_at >= ${carts.createdAt}
        and (c.id = ${carts.customerId} or lower(c.email) = ${email}))
    or exists (select 1 from carts other
      where other.site_id = ${siteId} and other.id <> ${carts.id} and lower(other.email) = ${email}
        and (other.updated_at > ${quietSince} or other.abandoned_mail_sent_at > ${dayAgo}))
  )`;
}

/** Asked this store to stop (D150). */
const optedOut = (siteId: number): SQL =>
  sql`exists (select 1 from cart_reminder_opt_outs s where s.site_id = ${siteId} and s.email = lower(trim(${carts.email})))`;

/** Newest first: of one person's carts, the last one is what they still want. */
function candidates(siteId: number, now: Date, seen: number[]): Promise<Candidate[]> {
  return db
    .select({
      cartId: carts.id,
      token: carts.token,
      email: carts.email,
      currency: carts.currency,
      language: carts.language,
    })
    .from(carts)
    .where(
      and(
        eq(carts.siteId, siteId),
        quietCarts(now),
        sql`not ${movedOn(siteId, now)}`,
        sql`not ${optedOut(siteId)}`,
        seen.length > 0 ? notInArray(carts.id, seen) : undefined,
      ),
    )
    .orderBy(desc(carts.updatedAt), desc(carts.id))
    .limit(PER_TURN) as Promise<Candidate[]>;
}

/**
 * Whether a payment for this cart has gone through or still might. Some take
 * days to be confirmed (D101), and the cart stays open until they are.
 *
 * Not knowing counts as yes: the cart is looked at again next hour, and telling
 * somebody who has paid that they forgot to is the worse mistake.
 */
async function beingPaid(orgId: string, cartId: number, intentOf: typeof retrievePaymentIntent): Promise<boolean> {
  const [session] = await db
    .select({ reference: checkoutSessions.paymentReference, accountId: checkoutSessions.stripeAccountId })
    .from(checkoutSessions)
    .where(
      and(
        eq(checkoutSessions.cartId, cartId),
        eq(checkoutSessions.provider, "stripe"),
        sql`${checkoutSessions.paymentReference} is not null`,
      ),
    )
    .orderBy(desc(checkoutSessions.createdAt))
    .limit(1);
  if (!session?.reference) return false;
  // Stripe is no longer connected, so there is nobody to ask and no payment to come.
  const accountId = await paymentAccount(orgId, session.accountId);
  if (!accountId) return false;
  const intent = await intentOf(accountId, session.reference);
  if (!intent.ok) return !intent.gone;
  return intent.paid || intent.status === "processing" || intent.status === "requires_capture";
}

/**
 * Sends one reminder per abandoned cart.
 *
 * **Store by store, a few carts at a time, in a different order each run**
 * (D102). It used to take the 200 oldest carts of every store together, and a
 * cart it passed over stayed among them: 200 carts of a store that was offline
 * stopped the reminders of every other store for a day.
 *
 * **Claims the cart before sending, not after.** The marker is written first so
 * a crash mid-send costs one missed email rather than a duplicate on the next
 * hourly pass — and the claim is conditional (`is null`), so two overlapping
 * runs cannot both take the same cart. Losing a reminder is a small failure;
 * mailing the same person hourly is how a domain gets blocked.
 */
export async function sweepAbandonedCarts(
  now: Date = new Date(),
  opts: { budgetMs?: number; send?: typeof sendMerchantMail; intentOf?: typeof retrievePaymentIntent } = {},
): Promise<SweepResult> {
  const send = opts.send ?? sendMerchantMail;
  const intentOf = opts.intentOf ?? retrievePaymentIntent;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const result: SweepResult = { considered: 0, sent: 0, skipped: 0, failed: 0, problems: [], unfinished: null };

  // Only stores that opted in: this mail leaves from the merchant's domain.
  const stores = await db
    .select()
    .from(sites)
    .where(
      and(
        eq(sites.abandonedCartEmails, true),
        sql`exists (select 1 from ${carts} where ${carts.siteId} = ${sites.id} and ${quietCarts(now)})`,
      ),
    )
    .orderBy(sql`random()`);

  let turn: { site: Site; seen: number[] }[] = stores.map((site) => ({ site, seen: [] }));
  while (turn.length > 0) {
    const again: typeof turn = [];
    for (const [i, { site, seen }] of turn.entries()) {
      const outOfTime = () => Date.now() >= stopAt;
      const stop = () => {
        result.unfinished = `Ran out of time with carts left in ${turn.length - i + again.length} of ${stores.length} stores.`;
        return result;
      };
      if (outOfTime()) return stop();
      try {
        /** The link in the mail opens a store that is not serving. Not claimed, so it still goes if the store comes back in time. */
        if ((await siteHalted(site.id)).halted) continue;
        const found = await candidates(site.id, now, seen);
        const reminded = new Set<string>();
        for (const c of found) {
          if (outOfTime()) return stop();
          seen.push(c.cartId);
          result.considered++;
          // The query sees only reminders sent before it ran.
          const person = c.email.trim().toLowerCase();
          if (reminded.has(person)) {
            result.skipped++;
            continue;
          }
          reminded.add(person);
          await remind(site, c, { now, send, intentOf }, result);
        }
        if (found.length === PER_TURN) again.push({ site, seen });
      } catch (e) {
        result.failed++;
        result.problems.push(`store ${site.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    turn = again;
  }
  return result;
}

async function remind(
  site: Site,
  c: Candidate,
  how: { now: Date; send: typeof sendMerchantMail; intentOf: typeof retrievePaymentIntent },
  result: SweepResult,
): Promise<void> {
  try {
    const stop = sealOptOut(site.id, c.email);
    // Before the cart is claimed, so it still goes out once the key is set.
    if (!stop) throw new Error("No reminder can go out: SUPABASE_SERVICE_ROLE_KEY is not set, so it would have no link to stop them.");
    if (await beingPaid(site.orgId, c.cartId, how.intentOf)) {
      result.skipped++;
      return;
    }
    const lines = await db
      .select({
        productId: cartLines.productId,
        variantId: cartLines.variantId,
        quantity: cartLines.quantity,
        unitPriceMinor: cartLines.unitPriceMinorAtAdd,
        productName: products.name,
        variantName: variants.title,
      })
      .from(cartLines)
      .innerJoin(products, eq(products.id, cartLines.productId))
      .leftJoin(variants, eq(variants.id, cartLines.variantId))
      // An option since removed is not something to come back for.
      .where(and(eq(cartLines.cartId, c.cartId), offered));

    // Emptied since it was picked, or nothing in it is sold any more.
    if (lines.length === 0) {
      result.skipped++;
      return;
    }

    const claimed = await db
      .update(carts)
      .set({ abandonedMailSentAt: how.now, status: "abandoned" })
      .where(and(eq(carts.id, c.cartId), quietCarts(how.now)))
      .returning({ id: carts.id });
    if (claimed.length === 0) {
      // Another run took it between the select and here, or it was bought or used again.
      result.skipped++;
      return;
    }

    /**
     * In the language the shopper last used the cart in (D55) — while the
     * store still offers it; otherwise the store's own. The link goes back to
     * the cart under that language's prefix, so the page matches the email.
     */
    const language =
      c.language && c.language !== site.defaultLanguage && (site.languages ?? []).includes(c.language)
        ? c.language
        : null;
    const named = await translateCartLines(
      site.id,
      language,
      lines.map((l) => ({
        ...l,
        title: l.variantName ? `${l.productName} — ${l.variantName}` : l.productName,
      })),
    );
    const items: AbandonedCartItem[] = named.map((l) => ({
      name: l.title,
      quantity: l.quantity,
      unitPriceMinor: l.unitPriceMinor,
    }));
    const subtotalMinor = items.reduce((sum, i) => sum + i.unitPriceMinor * i.quantity, 0);

    const pages = `${storefrontUrl(site)}${language ? `/${language}` : ""}`;
    const email = abandonedCart({
      storeName: site.name,
      items,
      subtotalMinor,
      currency: c.currency,
      /**
       * The token restores the cart, so this link is a bearer credential for
       * it — the same shape as a digital-delivery grant. It goes only to the
       * address the shopper typed into that cart.
       */
      recoverUrl: `${pages}/cart?recover=${encodeURIComponent(c.token)}`,
      stopUrl: `${pages}/cart-reminders/${stop}`,
      supportEmail: site.contactEmail,
      lang: language ?? site.defaultLanguage,
    });

    const sent = await how.send(site.orgId, {
      to: c.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
      template: "abandoned_cart",
      siteId: site.id,
      unsubscribeUrl: `${pages}/api/cart-reminders/${stop}`,
    });

    if (sent.sent) {
      result.sent++;
    } else {
      /**
       * Counted as failed but **not un-claimed**. A refusal is usually
       * suppression — the address already bounced or complained — and
       * retrying next hour would be precisely the wrong response to it.
       */
      result.failed++;
      result.problems.push(`cart ${c.cartId}: ${sent.reason ?? "send refused"}`);
    }
  } catch (e) {
    result.failed++;
    result.problems.push(`cart ${c.cartId}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
