import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { handler, parseJson } from "@/lib/api";
import { operatorActorFor, requireOperator } from "@/lib/auth/operator";
import { reviewTarget } from "@/lib/marketplace/queries";

/**
 * `POST /api/admin/marketplace/:id/delist { reason }` (D54) — take a theme
 * down (`platform.delistListing`: `high`, step-up). Nobody can install it
 * afterwards, buyers included: how a rights holder's take-down is honoured.
 */
export const POST = handler(async (req, { params }) => {
  const op = await requireOperator();
  const { listing } = await reviewTarget(Number((await params).id));
  const raw = await req.text();
  const input = raw ? parseJson(raw) : {};
  const outcome = await invokeAction(
    "platform.delistListing",
    { ...input, listingId: listing.id },
    { actor: operatorActorFor(op, listing.orgId, req), dryRun: new URL(req.url).searchParams.get("dryRun") === "1" },
  );
  return NextResponse.json(outcome);
});
