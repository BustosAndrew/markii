import { randomBytes } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { normalizeAddress } from "../address";
import { shopperBadRequest, shopperConflict, shopperNotFound } from "../api";
import { currentCustomerId } from "../auth/shopper";
import { storefrontHeld } from "../billing/standing";
import { standingFor } from "../billing/standing-guard";
import { recordShopEvent } from "../analytics/record";
import { agentSource, REFERRER_HEADER, sourceOf, type TrafficSource } from "../traffic-source";
import { parseAgentName } from "../agents";
import { cartLines, carts, db, sites, type Cart, type Site } from "../db";
import { namedChoices, normalizeChoices, sameChoices } from "./add-ons";
import { assertAccess } from "./memberships";
import { priceCart, productOnSite, unitPriceOf, type PricedCart } from "./pricing";
import { variants } from "../db";
import { CART_LIFE_DAYS } from "../retention";
import { translateCartLines } from "@/lib/i18n/cart";
import { shopperErrorText, type ShopperErrorId } from "@/lib/i18n/errors";
import { limitedPerCustomer, mayStartFree, type DiscountRejection } from "./discounts";
import type { MoneyComponent } from "./pricing";
import { withoutHeldRails } from "../x402-hold";
import { offered } from "./offered";

/**
 * Cart service (§18.4).
 *
 * Every function here takes the **store** as well as the cart, and every lookup
 * is scoped by it. A cart token is a bearer credential with no session behind
 * it, so "the token is valid" is not the same question as "this cart belongs to
 * the store being asked" — and answering only the first would let one
 * storefront read and mutate another's carts.
 */

/** Carts live long enough to come back to tomorrow, not long enough to hoard stock. */
export const CART_TTL_MS = CART_LIFE_DAYS * 24 * 60 * 60 * 1000;

/**
 * 256 bits from a CSPRNG. This token is the shopper's only credential — it
 * protects an email address and a shipping address — so it is never derived
 * from the row id, a timestamp, or anything else enumerable.
 */
function newCartToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function loadStore(slug: string): Promise<Site> {
  const [site] = await db.select().from(sites).where(eq(sites.slug, slug)).limit(1);
  if (!site) throw shopperNotFound("storeNotFound");
  return { ...site, paymentProviders: withoutHeldRails(site.paymentProviders) };
}

/**
 * A store that is not accepting orders says so once, here.
 *
 * Every purchase path already calls this — cart, card checkout, x402 checkout
 * and membership checkout alike — which is why the account-standing check lives
 * here rather than in each route. A payment route added tomorrow inherits it.
 *
 * **The shopper is never told why.** All three refusals share one shape and one
 * silence: "this merchant did not pay their bill" is Markii's business with the
 * merchant, not something to publish to their customers.
 */
export async function assertPurchasable(site: Site): Promise<void> {
  if (site.status === "paused") throw shopperConflict("storePaused");
  if (!site.purchasesEnabled) throw shopperConflict("purchasesDisabled");

  const standing = await standingFor(site.orgId);
  if (standing && storefrontHeld(standing)) {
    throw shopperConflict("notAcceptingOrders");
  }
}

/**
 * Where the shopper starting this cart came from (D161): the assistant filling it,
 * or else what linked to the page they are on. That page's own address is the
 * `Referer`; what linked to it is only known to the browser, which sends its host.
 */
export function cartSource(req: Request): TrafficSource | null {
  const agent = agentSource(parseAgentName(req.headers.get("user-agent")));
  if (agent) return agent;
  let params = new URLSearchParams();
  try {
    params = new URL(req.headers.get("referer") ?? "").searchParams;
  } catch {
    // Opened by something that does not say which page it is on.
  }
  return sourceOf({ params, referrer: req.headers.get(REFERRER_HEADER), host: req.headers.get("host") });
}

export async function createCart(site: Site, source: TrafficSource | null = null): Promise<Cart> {
  const [cart] = await db
    .insert(carts)
    .values({
      token: newCartToken(),
      siteId: site.id,
      source,
      expiresAt: new Date(Date.now() + CART_TTL_MS),
    })
    .returning();
  return cart;
}

/** Loads an open cart by token, scoped to the store that asked for it. */
export async function loadCart(site: Site, token: string): Promise<Cart> {
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.token, token), eq(carts.siteId, site.id)))
    .limit(1);
  if (!cart) throw shopperNotFound("cartNotFound");
  if (cart.status === "converted") throw shopperConflict("cartCheckedOut");
  if (cart.expiresAt < new Date()) throw shopperConflict("cartExpired");
  return cart;
}

async function touch(cartId: number): Promise<Cart> {
  const [row] = await db
    .update(carts)
    .set({ updatedAt: new Date() })
    .where(eq(carts.id, cartId))
    .returning();
  return row;
}

/**
 * Adds an item, or raises the quantity if it is already in the cart.
 *
 * The currency is fixed by the first item and enforced for the rest. A mixed cart is
 * refused rather than converted: a quietly converted total would be a price the
 * merchant never set.
 */
export async function addLine(
  site: Site,
  cart: Cart,
  input: { productId: number; variantId?: number | null; quantity: number; addOnIds?: number[]; addOnVariantIds?: number[] },
): Promise<Cart> {
  const product = await productOnSite(site.id, input.productId);
  if (!product) throw shopperNotFound("productNotFound");
  if (!product.enabled) throw shopperConflict("productNotForSale", { product: product.name });

  /**
   * Membership gate (§18.9), enforced here rather than only on the product page.
   * The page is a view; this is the write, and a shopper who knows a product id
   * can post straight to the cart without ever loading it.
   */
  const customerId = await currentCustomerId(site.id);
  await assertAccess(product, customerId);

  /**
   * Claim the cart for the shopper the request names, the moment one does
   * (never overwriting a claim — the rule `attachShopper` keeps). It matters
   * for an **exported** storefront (D53): its server adds lines with a
   * storefront key naming a member, then sends the shopper to this store's
   * hosted cart, where they are not signed in. The claim is how checkout
   * knows whose membership the cart was filled under.
   */
  if (customerId !== null && cart.customerId === null) {
    const [claimed] = await db
      .update(carts)
      .set({ customerId, updatedAt: new Date() })
      .where(and(eq(carts.id, cart.id), isNull(carts.customerId)))
      .returning();
    if (claimed) cart = claimed;
  }

  /**
   * Which option is being bought. Left out, the only one there is; between
   * several it is refused, because a line without one is priced and stocked as
   * the product itself, which is neither.
   */
  const options = await db
    .select()
    .from(variants)
    .where(and(eq(variants.productId, product.id), offered))
    .orderBy(asc(variants.position), asc(variants.id));
  const variant =
    input.variantId != null
      ? options.find((v) => v.id === input.variantId)
      : options.length === 1
        ? options[0]
        : null;
  if (variant === undefined) throw shopperNotFound("variantNotFound");
  if (variant === null && options.length > 1) {
    throw shopperConflict("chooseVariant", { product: product.name }, {
      variants: options.map((v) => ({ id: v.id, title: v.title })),
    });
  }
  const variantId = variant?.id ?? null;

  const existingLines = await db.select().from(cartLines).where(eq(cartLines.cartId, cart.id));
  if (existingLines.length === 0 && cart.currency !== product.currency) {
    await db
      .update(carts)
      .set({ currency: product.currency })
      .where(eq(carts.id, cart.id));
  } else if (existingLines.length > 0 && product.currency !== cart.currency) {
    throw shopperBadRequest("currencyMismatch", {
      cartCurrency: cart.currency,
      product: product.name,
      productCurrency: product.currency,
    });
  }

  const unitPriceMinorAtAdd = unitPriceOf(product, variant);
  const named = await namedChoices(input.addOnIds, input.addOnVariantIds);
  const addOnIds = normalizeChoices(product.addOns, named.choices);
  // The same item with the same add-ons is one line; a different choice is another (migration 0059).
  const match = existingLines.find(
    (l) =>
      l.productId === product.id &&
      l.variantId === variantId &&
      sameChoices(normalizeChoices(product.addOns, l.addOnIds), addOnIds),
  );

  if (match) {
    await db
      .update(cartLines)
      .set({ quantity: match.quantity + input.quantity, updatedAt: new Date() })
      .where(eq(cartLines.id, match.id));
  } else {
    await db.insert(cartLines).values({
      cartId: cart.id,
      productId: product.id,
      variantId,
      quantity: input.quantity,
      addOnIds,
      unitPriceMinorAtAdd,
    });
  }
  // A membership that renews makes no order, so its cart would look like one nobody finished.
  if (existingLines.length === 0 && product.grantsRenewalInterval === "none") await recordShopEvent("cart", cart);
  return touch(cart.id);
}

/**
 * Changes which add-ons a line carries, and which option of each — the cart's
 * checkbox and picker per line.
 *
 * `chosen` is the whole new choice, normalised as `addLine` normalises it, so
 * an unlisted id is ignored rather than refused. The line's
 * identity includes its add-ons (migration 0059), so if another line of the same
 * item already carries the new choice the two **merge**: its quantity grows and
 * this line goes, in one transaction. Updating in place would break the unique
 * index, and two lines for one choice is the duplicate the index exists to stop.
 *
 * Nothing is priced here. The price stamped at add (`unitPriceMinorAtAdd`) is the
 * item's own and does not move; add-ons are always charged at today's price.
 */
export async function setLineAddOns(
  site: Site,
  cart: Cart,
  lineId: number,
  chosen: { addOnIds?: number[]; addOnVariantIds?: number[] },
): Promise<Cart> {
  const [line] = await db
    .select()
    .from(cartLines)
    .where(and(eq(cartLines.id, lineId), eq(cartLines.cartId, cart.id)))
    .limit(1);
  if (!line) throw shopperNotFound("cartLineNotFound");

  const product = await productOnSite(site.id, line.productId);
  if (!product) throw shopperNotFound("productNotFound");
  if (!product.enabled) throw shopperConflict("productNotForSale", { product: product.name });

  const named = await namedChoices(chosen.addOnIds, chosen.addOnVariantIds);
  const addOnIds = normalizeChoices(product.addOns, named.choices);
  if (sameChoices(normalizeChoices(product.addOns, line.addOnIds), addOnIds)) return touch(cart.id);

  await db.transaction(async (tx) => {
    const others = await tx
      .select()
      .from(cartLines)
      .where(and(eq(cartLines.cartId, cart.id), eq(cartLines.productId, line.productId)));
    const twin = others.find(
      (l) =>
        l.id !== line.id &&
        l.variantId === line.variantId &&
        sameChoices(normalizeChoices(product.addOns, l.addOnIds), addOnIds),
    );
    if (twin) {
      await tx
        .update(cartLines)
        .set({ quantity: twin.quantity + line.quantity, updatedAt: new Date() })
        .where(eq(cartLines.id, twin.id));
      await tx.delete(cartLines).where(eq(cartLines.id, line.id));
    } else {
      await tx
        .update(cartLines)
        .set({ addOnIds, updatedAt: new Date() })
        .where(eq(cartLines.id, line.id));
    }
  });
  return touch(cart.id);
}

/** Sets a line's quantity; zero removes it. */
export async function setLineQuantity(
  cart: Cart,
  lineId: number,
  quantity: number,
): Promise<Cart> {
  const [line] = await db
    .select()
    .from(cartLines)
    .where(and(eq(cartLines.id, lineId), eq(cartLines.cartId, cart.id)))
    .limit(1);
  if (!line) throw shopperNotFound("cartLineNotFound");

  if (quantity <= 0) {
    await db.delete(cartLines).where(eq(cartLines.id, line.id));
  } else {
    await db
      .update(cartLines)
      .set({ quantity, updatedAt: new Date() })
      .where(eq(cartLines.id, line.id));
  }
  return touch(cart.id);
}

export async function setCartContact(
  cart: Cart,
  input: {
    email?: string | null;
    shippingAddress?: Cart["shippingAddress"];
    shippingRateId?: string | null;
  },
): Promise<Cart> {
  const patch: Partial<typeof carts.$inferInsert> = { updatedAt: new Date() };
  if (input.email !== undefined) patch.email = input.email?.toLowerCase() ?? null;
  if (input.shippingAddress !== undefined) {
    patch.shippingAddress = input.shippingAddress && normalizeAddress(input.shippingAddress);
  }
  if (input.shippingRateId !== undefined) patch.shippingRateId = input.shippingRateId;

  const [row] = await db.update(carts).set(patch).where(eq(carts.id, cart.id)).returning();
  return row;
}

/**
 * Attach the signed-in shopper's customer record to a cart.
 *
 * **Nothing populated `carts.customerId` before shopper accounts existed**, so
 * every order was recorded as a guest's — which quietly emptied a customer's
 * order history, left digital-delivery grants unattributed, and made
 * per-customer discount limits uncountable. There was no signed-in shopper to
 * attribute to, so the gap was invisible rather than wrong.
 *
 * Called at checkout rather than only at cart creation, because a shopper may
 * fill a cart and *then* sign in — which is the ordinary way round.
 *
 * An existing `customerId` is never overwritten: the cart was already claimed,
 * and reassigning it on a shared device would move someone else's order.
 */
export async function attachShopper(site: Site, cart: Cart): Promise<Cart> {
  if (cart.customerId !== null) return cart;

  const customerId = await currentCustomerId(site.id);
  if (customerId === null) return cart;

  const [row] = await db
    .update(carts)
    .set({ customerId, updatedAt: new Date() })
    .where(eq(carts.id, cart.id))
    .returning();

  return row ?? cart;
}

/**
 * Who is buying, settled as checkout opens, and the cart priced for them.
 *
 * Until the email address is given or the shopper signs in, a "once per
 * customer" discount shows as applied, because nobody can say yet that it was
 * used (D99). If knowing them takes it off, the total goes **up** after they
 * agreed to it, so this refuses rather than charging the higher one. What was
 * learned stays on the cart, so it now shows the new total and asking again
 * goes through.
 */
export async function identifyShopper(site: Site, cart: Cart, email?: string): Promise<{ cart: Cart; priced: PricedCart }> {
  const newEmail = email !== undefined && email.toLowerCase() !== cart.email;
  const signedIn = cart.customerId === null && (await currentCustomerId(site.id)) !== null;
  const matters = (newEmail || signedIn) && ((await limitedPerCustomer(site.id)) || (await mayStartFree(site.id)));
  const shown = matters ? await priceCart(cart) : null;

  if (newEmail) cart = await setCartContact(cart, { email });
  if (signedIn) cart = await attachShopper(site, cart);
  const priced = await priceCart(cart);
  if (shown && shown.discounts.length > 0 && priced.totalMinor > shown.totalMinor) throw shopperConflict("discountDropped");
  return { cart, priced };
}

/**
 * The wire shape for a cart (§18.4).
 *
 * Money components carry their state alongside the number so a storefront
 * cannot render an uncalculated tax as "$0.00 tax". `totalState` is the one
 * field a checkout button must read: `provisional` means this is not yet an
 * amount anyone can be charged.
 */
export function serializeCart(cart: Cart, priced: PricedCart) {
  return {
    token: cart.token,
    storeId: cart.siteId,
    status: cart.status,
    customerId: cart.customerId,
    email: cart.email,
    discountCodes: cart.discountCodes,
    shippingAddress: cart.shippingAddress ?? null,
    shippingRateId: cart.shippingRateId,
    currency: priced.currency,
    lines: priced.lines,
    subtotalMinor: priced.subtotalMinor,
    discount: priced.discount,
    tax: priced.tax,
    shipping: priced.shipping,
    shippingRates: priced.shippingRates,
    shippingState: priced.shippingState,
    discounts: priced.discounts,
    renewal: priced.renewal,
    rejectedCodes: priced.rejectedCodes,
    totalMinor: priced.totalMinor,
    totalState: priced.totalState,
    issues: priced.issues,
    expiresAt: cart.expiresAt.toISOString(),
    updatedAt: cart.updatedAt.toISOString(),
  };
}

/**
 * Loads, prices, and serializes in one step — what every cart route returns.
 *
 * `language` names the lines in the shopper's language (D55, `shopperLanguage`
 * in `lib/i18n/cart.ts`). It renames lines on the way out and changes nothing
 * priced: the order this cart becomes is snapshotted from `priceCart`, in the
 * store's own language.
 */
export async function cartResponse(
  cart: Cart,
  opts: { language?: string | null; storeLanguage?: string | null } = {},
) {
  const priced = await priceCart(cart);
  const body = serializeCart(cart, priced);
  /**
   * The tax and shipping notes are Markii's sentences, so they follow the
   * shopper's language, or the store's own when that is not English. Shipping
   * rate and zone names inside them are the merchant's and stay as written.
   */
  const words = opts.language ?? opts.storeLanguage ?? null;
  const worded = {
    ...body,
    tax: wordNote(body.tax, words),
    shipping: wordNote(body.shipping, words),
    rejectedCodes: body.rejectedCodes.map((r) => ({ ...r, reason: wordRejection(r.reason, words) })),
  };
  if (!opts.language) return worded;
  return { ...worded, lines: await translateCartLines(cart.siteId, opts.language, body.lines) };
}

const REJECTION_WORDS: Record<DiscountRejection["code"], ShopperErrorId> = {
  not_found: "discountNotFound",
  disabled: "discountDisabled",
  not_started: "discountNotStarted",
  expired: "discountExpired",
  wrong_currency: "discountOtherCurrency",
  below_minimum: "discountBelowMinimum",
  usage_limit_reached: "discountUsageLimit",
  usage_limit_held: "discountLimitHeld",
  customer_limit_reached: "discountCustomerLimit",
  not_eligible: "discountNotEligible",
  no_matching_items: "discountNoMatch",
  does_not_combine: "discountNoCombine",
  not_on_renewing: "discountNotOnRenewing",
  renewing_not_free: "discountRenewingNotFree",
};

/** Why a code did not apply, in `lang`. `code` and the numbers beside it never change. */
function wordRejection(reason: DiscountRejection, lang: string | null): DiscountRejection {
  if (!lang || lang === "en") return reason;
  return { ...reason, message: shopperErrorText(REJECTION_WORDS[reason.code], {}, lang) };
}

/** A money component with its note in `lang`, and without the wording it came from. */
function wordNote<M extends MoneyComponent>(component: M, lang: string | null): M {
  const { noteWording, ...rest } = component;
  if (!noteWording || !lang || lang === "en") return rest as M;
  return { ...rest, note: shopperErrorText(noteWording.id, noteWording.vars, lang) } as M;
}
