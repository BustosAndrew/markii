import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, shopperBadRequest, parseJson } from "@/lib/api";
import {
  addLine,
  assertPurchasable,
  cartResponse,
  loadCart,
  loadStore,
  setCartContact,
  setLineAddOns,
  setLineQuantity,
} from "@/lib/commerce/cart";
import { rememberCartLanguage, shopperLanguage } from "@/lib/i18n/cart";

/** `GET`/`PATCH` `/api/cart/:token` (§18.4). */

const addressSchema = z.object({
  name: z.string().max(120).nullish(),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).nullish(),
  city: z.string().min(1).max(120),
  province: z.string().max(120).nullish(),
  postalCode: z.string().max(40).nullish(),
  country: z.string().length(2).regex(/^[A-Za-z]{2}$/),
  phone: z.string().max(40).nullish(),
});

/**
 * One PATCH body covers every cart mutation. Note what is **not** here: no
 * price, no total, no discount amount. §18.4's non-negotiable rule is that a
 * client-supplied amount is never trusted, and the cleanest way to honour that
 * is to give the client no field to supply one in.
 */
const patchSchema = z.object({
  add: z
    .object({
      productId: z.number().int().positive(),
      variantId: z.number().int().positive().nullish(),
      quantity: z.number().int().positive().max(999).default(1),
      addOnIds: z.array(z.number().int().positive()).max(20).optional(),
      /** The option (variant) of each add-on that comes in several. Naming one chooses its add-on. */
      addOnVariantIds: z.array(z.number().int().positive()).max(20).optional(),
    })
    .optional(),
  /** Quantity 0 removes the line. */
  setQuantity: z
    .object({ lineId: z.number().int().positive(), quantity: z.number().int().min(0).max(999) })
    .optional(),
  /** The line's whole new choice of add-ons and their options; `[]` removes every optional one. */
  setAddOns: z
    .object({
      lineId: z.number().int().positive(),
      addOnIds: z.array(z.number().int().positive()).max(20),
      addOnVariantIds: z.array(z.number().int().positive()).max(20).optional(),
    })
    .optional(),
  email: z.email().max(255).nullish(),
  shippingAddress: addressSchema.nullish(),
  shippingRateId: z.string().max(120).nullish(),
});

export const GET = handler(async (_req, { params }) => {
  const { site: slug, token } = await params;
  const site = await loadStore(slug);
  const cart = await loadCart(site, token);
  return NextResponse.json(await cartResponse(cart, { language: await shopperLanguage(site), storeLanguage: site.defaultLanguage }));
});

export const PATCH = handler(async (req, { params }) => {
  const { site: slug, token } = await params;
  const site = await loadStore(slug);
  await assertPurchasable(site);

  const input = patchSchema.parse(parseJson((await req.text()) || "{}"));
  if (Object.keys(input).length === 0) throw shopperBadRequest("noChanges");

  const language = await shopperLanguage(site);
  let cart = await rememberCartLanguage(await loadCart(site, token), language);
  if (input.add) {
    cart = await addLine(site, cart, {
      productId: input.add.productId,
      variantId: input.add.variantId,
      quantity: input.add.quantity,
      addOnIds: input.add.addOnIds,
      addOnVariantIds: input.add.addOnVariantIds,
    });
  }
  if (input.setAddOns) {
    cart = await setLineAddOns(site, cart, input.setAddOns.lineId, input.setAddOns);
  }
  if (input.setQuantity) {
    cart = await setLineQuantity(cart, input.setQuantity.lineId, input.setQuantity.quantity);
  }
  if (
    input.email !== undefined ||
    input.shippingAddress !== undefined ||
    input.shippingRateId !== undefined
  ) {
    /**
     * Only forward the keys the client actually sent. Passing
     * `input.shippingAddress ?? null` here would coerce *absent* to *cleared*,
     * so picking a shipping rate silently wiped the address the rate was quoted
     * against — and the cart then failed to price the shipping it had just been
     * told about. Absent and null are different instructions.
     */
    cart = await setCartContact(cart, {
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.shippingAddress !== undefined
        ? { shippingAddress: input.shippingAddress ?? null }
        : {}),
      ...(input.shippingRateId !== undefined ? { shippingRateId: input.shippingRateId } : {}),
    });
  }

  return NextResponse.json(await cartResponse(cart, { language, storeLanguage: site.defaultLanguage }));
});
