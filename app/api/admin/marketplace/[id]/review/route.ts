import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { handler, parseJson } from "@/lib/api";
import { operatorActorFor, requireOperator } from "@/lib/auth/operator";
import { reviewTarget } from "@/lib/marketplace/queries";

/**
 * `POST /api/admin/marketplace/:id/review { decision: "approve" | "reject", note? }`
 * (D54) — delegates to `platform.reviewListing` with an operator actor whose
 * org is the **designer's**, so the decision lands in their audit log.
 */
export const POST = handler(async (req, { params }) => {
  const op = await requireOperator();
  const { listing } = await reviewTarget(Number((await params).id));
  const raw = await req.text();
  const input = raw ? parseJson(raw) : {};
  const outcome = await invokeAction(
    "platform.reviewListing",
    { ...input, listingId: listing.id },
    { actor: operatorActorFor(op, listing.orgId, req), dryRun: new URL(req.url).searchParams.get("dryRun") === "1" },
  );
  return NextResponse.json(outcome);
});
