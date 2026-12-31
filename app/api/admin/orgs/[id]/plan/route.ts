import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { handler } from "@/lib/api";
import { operatorActorFor, requireOperator } from "@/lib/auth/operator";
import { platformOrgView } from "@/lib/platform/orgs";

/**
 * `PUT /api/admin/orgs/:idOrSlug/plan { planId, note? }` (D178) — any plan at no charge,
 * or `planId: null` to stop. Delegates to `platform.setPlan`. `?dryRun=1` shows the diff
 * without writing or asking Stripe to change anything.
 */
export const PUT = handler(async (req, { params }) => {
  const op = await requireOperator();
  const { id } = await params;
  const org = await platformOrgView(id);
  const outcome = await invokeAction("platform.setPlan", await req.json(), {
    actor: operatorActorFor(op, org.id, req),
    dryRun: new URL(req.url).searchParams.get("dryRun") === "1",
  });
  return NextResponse.json(outcome);
});
