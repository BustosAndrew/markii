import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logTraffic, parseAgentName } from "@/lib/agents";
import { badRequest, handler, notFound, parseJson } from "@/lib/api";
import { createCart } from "@/lib/commerce/cart";
import { deliveryForOrder } from "@/lib/commerce/delivery";
import { completeCheckout } from "@/lib/commerce/orders";
import { assertAccess } from "@/lib/commerce/memberships";
import { availableToSell } from "@/lib/commerce/pricing";
import {
  RESERVATION_TTL_MS,
  locationForVariant,
  reserveForSession,
  sweepExpiredReservations,
} from "@/lib/commerce/reservations";
import { cartLines, carts, checkoutSessions, db, orders, variants } from "@/lib/db";
import { defaultWallet } from "@/lib/integrations";
import {
  buildChallenge,
  decodePaymentHeader,
  verifyOnChain,
  X402_CURRENCY_MESSAGE,
  x402SettlesCurrency,
} from "@/lib/x402";
import { X402_ON_HOLD_MESSAGE, x402Available } from "@/lib/x402-hold";
import { checkoutSchema } from "@/lib/validation";
import { loadSite, storefrontHalted } from "@/lib/storefront";
import { addOnsFor } from "@/lib/storefront/add-ons";
import { productBySlug, productsById } from "@/lib/storefront/catalogue";
import {
  addOnCatalog,
  addOnName,
  choiceProductId,
  namedChoices,
  normalizeChoices,
  pickAddOn,
} from "@/lib/commerce/add-ons";
import { offered as optionOffered } from "@/lib/commerce/offered";

/**
 * The x402 agent checkout — one shot: challenge, pay, present the hash.
 *
 * §18.4 keeps this as "a peer path into the same order pipeline [that] must
 * write the same usage records", and that is what changed here: order creation,
 * stock movement, and the §17 metering event now go through
 * `lib/commerce/orders.ts` exactly as the human cart checkout does. Two rails,
 * one pipeline — which is the only way the threshold meter can be trusted, since
 * a sale that bypassed it would be invisible to billing forever.
 *
 * **What deliberately did not change is the quote.** This route still charges
 * `price × quantity` — the chosen variant's price, as the cart charges it — with
 * no tax or shipping, because that is the amount the
 * 402 challenge advertised and the agent has *already paid on-chain* by the time
 * the second request arrives. Refusing after settlement — as the human checkout
 * correctly does before it — would strand the agent's money. When §18.6 lands,
 * the fix belongs in the challenge, so the agent is quoted the full amount up
 * front rather than being surprised at completion.
 */
async function checkout(req: Request, siteSlug: string, input: unknown) {
  const data = await loadSite(siteSlug);
  if (!data) throw notFound("Site");
  const { site, baseUrl } = data;

  if (storefrontHalted(data)) {
    return NextResponse.json({ error: "store is paused" }, { status: 403 });
  }
  if (!x402Available()) {
    return NextResponse.json({ error: `${X402_ON_HOLD_MESSAGE} Buy by card through the store's cart: ${baseUrl}/cart` }, { status: 403 });
  }
  if (!site.purchasesEnabled || !site.paymentProviders.x402) {
    return NextResponse.json({ error: "purchases are disabled on this store" }, { status: 403 });
  }

  const { productId, productSlug, variantId, quantity, addOnIds, addOnVariantIds } = checkoutSchema.parse(input);
  if (productId == null && !productSlug) throw badRequest("productId or productSlug is required");
  const product =
    productId != null ? (await productsById(data, [productId]))[0] : await productBySlug(data, productSlug!);
  if (!product) throw notFound("Product");

  /**
   * Members-only products and recurring memberships are refused **before** the
   * challenge, as everything here is. An agent has no signed-in shopper: there
   * is no membership to check, and no one a renewal months later could charge.
   * The cart refuses both for an anonymous shopper; this rail used to sell them
   * to anyone with USDC, while `agent.md` said it would not.
   */
  await assertAccess(product, null);
  // The same test the cart's `recurringMembershipInCart` applies.
  if (product.grantsRenewalInterval !== "none") {
    return NextResponse.json(
      { error: "this is a recurring membership — it is bought by a signed-in shopper on the store, not through the agent checkout" },
      { status: 409 },
    );
  }

  /**
   * Stock has two sources during the variant migration and reading the wrong one
   * oversells: for a variant-backed product the ledger is authoritative and
   * `products.stock` is stale legacy; for everything else `products.stock` is
   * still the only number there is.
   *
   * **The variant is the agent's to choose.** With several, one is required and
   * the refusal lists them — this rail used to buy the first and charge the
   * product's own price, so an agent paid a different amount than a shopper did
   * for the same variant, and got a variant it never picked. One variant is
   * unambiguous and needs no id.
   */
  const productVariants = await db
    .select({
      id: variants.id,
      title: variants.title,
      sku: variants.sku,
      priceMinor: variants.priceMinor,
      inventoryPolicy: variants.inventoryPolicy,
    })
    .from(variants)
    .where(and(eq(variants.productId, product.id), optionOffered))
    .orderBy(variants.position, variants.id);

  let defaultVariant: (typeof productVariants)[number] | undefined;
  if (variantId != null) {
    defaultVariant = productVariants.find((v) => v.id === variantId);
    if (!defaultVariant) throw notFound("Variant");
  } else if (productVariants.length === 1) {
    defaultVariant = productVariants[0];
  } else if (productVariants.length > 1) {
    return NextResponse.json(
      {
        error: "this product comes in variants — send the one you want as variantId",
        variants: productVariants.map((v) => ({
          id: v.id,
          title: v.title,
          sku: v.sku,
          priceMinor: v.priceMinor,
          currency: product.currency,
        })),
      },
      { status: 409 },
    );
  }
  /** What a unit costs — the variant's own price, exactly as `priceCart` charges it. */
  const unitPriceMinor = defaultVariant ? defaultVariant.priceMinor : product.priceCents;
  const variantTitle = defaultVariant && productVariants.length > 1 ? defaultVariant.title : null;
  const itemName = variantTitle ? `${product.name} — ${variantTitle}` : product.name;

  /**
   * A variant the merchant sells past zero (`continue`) is never short — the
   * reservation below honours that, and refusing here instead turned agents
   * away from a sale the store takes from shoppers.
   */
  if (product.trackStock && defaultVariant?.inventoryPolicy !== "continue") {
    const available = defaultVariant ? await availableToSell(defaultVariant.id) : product.stock;
    if (available < quantity) {
      return NextResponse.json(
        { error: `insufficient stock: ${available} left, ${quantity} requested` },
        { status: 409 },
      );
    }
  }

  /**
   * Checked *before* the challenge is issued, not at reservation time. A
   * variant with nowhere to hold stock cannot be reserved, and discovering that
   * after the agent has already settled on-chain would take their money for an
   * order the store cannot record. Stock that is not counted is not held anywhere.
   */
  if (product.trackStock && defaultVariant && (await locationForVariant(defaultVariant.id)) == null) {
    return NextResponse.json(
      { error: "store has no stock location configured for this product" },
      { status: 503 },
    );
  }

  // Before the challenge: an agent that settles a non-USD price has paid at a rate nobody chose.
  if (!x402SettlesCurrency(product.currency)) {
    return NextResponse.json({ error: X402_CURRENCY_MESSAGE, currency: product.currency }, { status: 409 });
  }

  const payTo = site.walletAddress ?? (await defaultWallet(site.orgId));
  if (!payTo) {
    return NextResponse.json(
      { error: "store has no receiving wallet configured" },
      { status: 503 },
    );
  }

  /**
   * Mandatory add-ons are part of the item (§18.4): `priceCart` adds every one
   * whether or not the shopper asked, so this rail does too — it used to leave
   * them out, so an agent paid less than a shopper and its order lacked them.
   * Priced and filtered exactly as `priceCart` does (`addOnsFor`), in the
   * store's own names, as an order records them.
   *
   * Optional ones are bought by naming them in `addOnIds`, as a shopper ticks
   * them on the product page. One that is not on offer is refused before the
   * challenge with the list that is — never dropped silently, which would
   * charge an agent for less than it asked for and let it believe otherwise.
   */
  const offered = await addOnsFor(site.id, product);
  if (offered.blocked) {
    return NextResponse.json(
      { error: "an add-on this product is always sold with is priced in another currency, so it cannot be bought right now" },
      { status: 409 },
    );
  }
  const listAddOns = () =>
    [...offered.required.map((a) => ({ ...a, required: true })), ...offered.optional.map((a) => ({ ...a, required: false }))].map(
      ({ productId, name, priceMinor, required, variants }) => ({ productId, name, priceMinor, required, ...(variants ? { variants } : {}) }),
    );
  const named = await namedChoices(addOnIds, addOnVariantIds);
  const isOffered = (id: number) => [...offered.required, ...offered.optional].some((a) => a.productId === id);
  const unknownAddOns = [
    ...(addOnIds ?? []).filter((id) => !isOffered(id)),
    ...named.choices.flatMap((c) => (typeof c !== "number" && !isOffered(c.productId) ? [c.variantId] : [])),
    ...named.unknownVariantIds,
  ];
  if (unknownAddOns.length) {
    return NextResponse.json(
      { error: `add-on ${unknownAddOns.join(", ")} is not offered with this product`, addOns: listAddOns() },
      { status: 409 },
    );
  }
  const chosen = normalizeChoices(product.addOns, named.choices);
  const catalog = await addOnCatalog(product.addOns.map((a) => a.productId));
  const picked = [
    ...offered.required.map((a) => ({ ...a, mandatory: true })),
    ...offered.optional.filter((a) => chosen.some((c) => choiceProductId(c) === a.productId)).map((a) => ({ ...a, mandatory: false })),
  ].map((a) => {
    const choice = chosen.find((c) => choiceProductId(c) === a.productId);
    const pick = pickAddOn(catalog, { id: a.productId, priceCents: a.priceMinor }, typeof choice === "object" ? choice.variantId : null);
    return { ...a, ...pick, name: addOnName(a, pick) };
  });
  // Never guessed, as the item's own variant is not: the agent would pay for an option it did not pick.
  const unpicked = picked.filter((a) => a.needsOption);
  if (unpicked.length) {
    return NextResponse.json(
      {
        error: `add-on ${unpicked.map((a) => `"${a.name}"`).join(", ")} comes in options — send the variant you want in addOnVariantIds`,
        addOns: listAddOns(),
      },
      { status: 409 },
    );
  }
  // The cart refuses a line whose add-on has run out, so this does too, before the challenge.
  const short = picked.find((a) => a.left !== null && a.left < quantity);
  if (short) {
    return NextResponse.json(
      { error: `insufficient stock of add-on "${short.name}": ${Math.max(short.left ?? 0, 0)} left, ${quantity} requested` },
      { status: 409 },
    );
  }
  for (const a of picked) {
    if (a.variantId != null && !catalog.uncounted?.has(a.productId) && (await locationForVariant(a.variantId)) == null) {
      return NextResponse.json({ error: `store has no stock location configured for add-on "${a.name}"` }, { status: 503 });
    }
  }
  const addOns = picked.map((a) => ({
    productId: a.productId,
    variantId: a.variantId,
    name: a.name,
    unitPriceMinor: a.priceMinor,
    mandatory: a.mandatory,
  }));
  // Nobody is signed in here and no address is asked for, so a membership would have no one to belong to (D89).
  const membership = [product, ...(await productsById(data, addOns.map((a) => a.productId)))].find(
    (p) => p.grantsTierId != null,
  );
  if (membership) {
    return NextResponse.json(
      { error: `"${membership.name}" is a membership, which belongs to an email address — buy it through /api/cart with one instead` },
      { status: 409 },
    );
  }
  const perUnitMinor = unitPriceMinor + addOns.reduce((s, a) => s + a.unitPriceMinor, 0);

  const amountCents = perUnitMinor * quantity;
  const userAgent = req.headers.get("user-agent");
  const resource = `${baseUrl}/api/checkout`;
  const withAddOns = addOns.length ? ` (with ${addOns.map((a) => a.name).join(", ")})` : "";
  /** What the amount is made of, beside the x402 challenge, so an agent can see why it differs from a listed price. */
  const quote = {
    currency: product.currency,
    quantity,
    unitPriceMinor,
    addOns: addOns.map(({ productId, variantId, name, unitPriceMinor, mandatory }) => ({
      productId,
      ...(variantId != null ? { variantId } : {}),
      name,
      unitPriceMinor,
      required: mandatory,
    })),
    totalMinor: amountCents,
  };
  const challenge = () => ({
    ...buildChallenge({
      resource,
      description: `${quantity}× ${itemName}${withAddOns} from ${site.name}`,
      payTo,
      amountCents,
    }),
    quote,
  });

  await logTraffic({ siteId: site.id, path: "/api/checkout", userAgent, productId: product.id });

  const paymentHeader = req.headers.get("x-payment");
  if (!paymentHeader) {
    return NextResponse.json(challenge(), { status: 402 });
  }

  const payload = decodePaymentHeader(paymentHeader);
  const skipVerification = process.env.DEMO_SKIP_PAYMENT_VERIFICATION === "1";
  if (!payload?.txHash && !skipVerification) {
    return NextResponse.json(
      { ...challenge(), error: "X-PAYMENT header must contain a txHash" },
      { status: 402 },
    );
  }

  if (payload?.txHash) {
    const [reused] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.txHash, payload.txHash), eq(orders.status, "success")))
      .limit(1);
    if (reused) {
      return NextResponse.json(
        { error: "this transaction has already been used for an order" },
        { status: 409 },
      );
    }
  }

  const verification = skipVerification
    ? { ok: true as const, from: payload?.from }
    : await verifyOnChain({ txHash: payload!.txHash!, payTo, amountCents });

  /**
   * A failed payment is recorded directly rather than through the pipeline: it
   * produced no sale, so there is nothing to meter and no stock to move. The row
   * exists because "this agent tried and the payment did not verify" is the half
   * of the record a merchant needs during an incident.
   */
  if (!verification.ok) {
    await db.insert(orders).values({
      siteId: site.id,
      productId: product.id,
      quantity,
      status: "failed",
      amountCents,
      currency: "USDC",
      provider: "x402",
      txHash: payload?.txHash ?? null,
      agentUserAgent: userAgent ?? "",
      agentName: parseAgentName(userAgent),
      agentWalletAddress: payload?.from ?? null,
    });
    return NextResponse.json(
      { ...challenge(), error: `payment verification failed: ${verification.reason}` },
      { status: 402 },
    );
  }

  /**
   * Reservation happens *after* verification on this rail, and that is correct
   * rather than a shortcut: x402 settles on-chain before the agent ever calls
   * back, so there is no authorization window to hold stock across. The human
   * card path reserves first because there the authorization really is separate
   * from the capture.
   */
  await sweepExpiredReservations();

  const cart = await createCart(site);
  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS);

  await db.transaction(async (tx) => {
    await tx.insert(cartLines).values({
      cartId: cart.id,
      productId: product.id,
      variantId: defaultVariant?.id ?? null,
      quantity,
      unitPriceMinorAtAdd: unitPriceMinor,
      addOnIds: chosen,
    });
    const sold = {
      productId: product.id,
      variantId: defaultVariant?.id ?? null,
      quantity,
      addOns: addOns.map(({ productId, variantId, name, unitPriceMinor }) => ({ productId, variantId, name, unitPriceMinor })),
    };
    await tx.insert(checkoutSessions).values({
      id: sessionId,
      cartId: cart.id,
      siteId: site.id,
      provider: "x402",
      status: "processing",
      subtotalMinor: amountCents,
      totalMinor: amountCents,
      currency: product.currency,
      /**
       * One line, built here rather than from `priceCart`: this rail charges
       * exactly what the 402 challenge advertised, and re-pricing at this point
       * could itemise an amount other than the one already settled on-chain.
       */
      lineSnapshot: [
        {
          ...sold,
          // Named as `priceCart` names a line, so the order reads the same whichever rail took it.
          title: defaultVariant ? `${product.name} — ${defaultVariant.title}` : product.name,
          variantTitle: defaultVariant?.title ?? null,
          sku: defaultVariant?.sku ?? product.sku,
          unitPriceMinor,
          subtotalMinor: amountCents,
        },
      ],
      expiresAt,
    });
    await reserveForSession(tx, { id: sessionId, cartId: cart.id, expiresAt }, [sold], { paid: true });
  });

  const [session] = await db
    .select()
    .from(checkoutSessions)
    .where(eq(checkoutSessions.id, sessionId))
    .limit(1);

  const { orderId } = await completeCheckout({
    session,
    paymentReference: payload?.txHash ?? sessionId,
    payerReference: payload?.from ?? verification.from ?? null,
    userAgent,
    agentName: parseAgentName(userAgent),
  });

  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

  // The cart existed only to carry this order's lines through the pipeline.
  await db.update(carts).set({ status: "converted" }).where(eq(carts.id, cart.id));

  /**
   * Digital goods are handed over in the same exchange that pays for them
   * (§18.8). This is the D5 story finishing on the rail that can actually
   * finish it: an agent discovers, buys, and *receives* — no address, no
   * shipping step, nothing left pending.
   */
  const delivery = await deliveryForOrder(db, order.id, baseUrl);

  return NextResponse.json(
    {
      success: true,
      order: {
        id: order.id,
        number: order.number,
        product: { id: product.id, name: product.name, slug: product.slug },
        variant: defaultVariant ? { id: defaultVariant.id, title: defaultVariant.title } : null,
        addOns: quote.addOns,
        quantity,
        amountCents,
        currency: "USDC",
        txHash: order.txHash,
        status: order.status,
      },
      delivery,
      fulfillment: {
        message:
          delivery.downloads.length > 0 || delivery.licenceKeys.length > 0
            ? `Order confirmed — ${quantity}× ${itemName}. Your download is ready below.`
            : `Order confirmed — ${quantity}× ${itemName}. Thank you for shopping at ${site.name}.`,
        support: `${baseUrl}/agent.md`,
      },
    },
    {
      headers: {
        "x-payment-response": Buffer.from(
          JSON.stringify({ success: true, txHash: order.txHash, network: "base-sepolia" }),
        ).toString("base64"),
      },
    },
  );
}

export const POST = handler(async (req, { params }) => {
  const { site } = await params;
  const raw = await req.text();
  return checkout(req, site, raw ? parseJson(raw) : {});
});

// GET makes curl demos easy: /api/checkout?productSlug=x&variantId=7&quantity=1
export const GET = handler(async (req, { params }) => {
  const { site } = await params;
  const sp = new URL(req.url).searchParams;
  return checkout(req, site, {
    productSlug: sp.get("productSlug") ?? undefined,
    productId: sp.get("productId") ? Number(sp.get("productId")) : undefined,
    variantId: sp.get("variantId") ? Number(sp.get("variantId")) : undefined,
    quantity: sp.get("quantity") ? Number(sp.get("quantity")) : undefined,
  });
});
