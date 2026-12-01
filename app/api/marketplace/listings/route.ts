import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { orgListings } from "@/lib/marketplace/queries";

/**
 * `GET /api/marketplace/listings` (D54) — the caller's org's own listings:
 * review state and note, every submitted version, and how many orgs bought
 * each. Who bought is not shown here; the designer's Stripe dashboard has
 * their own customers' details.
 */
export const GET = orgHandler(
  async (_req, { orgId }) => NextResponse.json({ items: await orgListings(orgId) }),
  { permission: "cms.read" },
);
