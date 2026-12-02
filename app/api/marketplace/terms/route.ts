import { NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { BUYER_LICENSE, SELLER_TERMS, THEME_TERMS_VERSION } from "@/lib/marketplace/terms";

/**
 * `GET /api/marketplace/terms` (D54) — the theme marketplace's current terms,
 * as Markdown: the buyer licence and the seller terms, and the `version` to
 * send as `acceptTerms` when buying, installing or submitting. Public — terms
 * are read before agreeing to them, signed in or not.
 */
export const GET = handler(async () =>
  NextResponse.json(
    { version: THEME_TERMS_VERSION, buyerLicense: BUYER_LICENSE, sellerTerms: SELLER_TERMS },
    { headers: { "cache-control": "public, max-age=300" } },
  ),
);
