import { and, eq, inArray, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, parseJson } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { evaluateDiscounts } from "@/lib/commerce/discounts";
import { mainCurrency } from "@/lib/commerce/store-currency";
import { db, products, sites } from "@/lib/db";
import { ownSites } from "@/lib/tenancy";

/**
 * `POST /api/discounts/validate` (§18.5) — would this code apply, and for how
 * much?
 *
 * A **preview**: it writes nothing, redeems nothing, and consumes no usage
 * allowance. It runs the same `evaluateDiscounts` the cart and checkout use, so
 * a merchant testing a code sees exactly what a shopper would — a second
 * implementation here could disagree with the one that charges money.
 */
const schema = z.object({
  siteId: z.number().int().positive(),
  codes: z.array(z.string().min(1).max(60)).min(1).max(10),
  /** The hypothetical cart. Lines are optional for an order-scoped check. */
  subtotalMinor: z.number().int().min(0),
  /** What the amounts here are in. Left out: the store's main currency. */
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        lineTotalMinor: z.number().int().min(0),
      }),
    )
    .max(200)
    .default([]),
  customerId: z.number().int().positive().nullish(),
});

export const POST = orgHandler(
  async (req, { orgId }) => {
    const input = schema.parse(parseJson((await req.text()) || "{}"));

    const [site] = await db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(orgId)))
      .limit(1);
    if (!site) throw badRequest("Unknown store");

    /**
     * With no lines supplied, treat the subtotal as one notional line so
     * order-scoped discounts still evaluate. Product- and collection-scoped ones
     * will correctly find nothing to match — which is the honest answer to
     * "would this apply?" when no products were named.
     */
    const lines =
      input.lines.length > 0
        ? input.lines
        : [{ productId: -1, lineTotalMinor: input.subtotalMinor }];

    const renewing = new Set(
      (
        await db
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.siteId, input.siteId),
              inArray(products.id, lines.map((l) => l.productId)),
              ne(products.grantsRenewalInterval, "none"),
            ),
          )
      ).map((p) => p.id),
    );

    const currency = input.currency?.toUpperCase() ?? (await mainCurrency(input.siteId));
    const result = await evaluateDiscounts({
      siteId: input.siteId,
      codes: input.codes,
      lines: lines.map((l) => ({ ...l, renews: renewing.has(l.productId) })),
      subtotalMinor: input.subtotalMinor,
      currency,
      customerId: input.customerId ?? null,
    });

    return NextResponse.json({
      ...result,
      currency,
      subtotalMinor: input.subtotalMinor,
      subtotalAfterDiscountMinor: input.subtotalMinor - result.totalDiscountMinor,
      preview: true,
    });
  },
  { permission: "commerce.read", previewOnly: true },
);
