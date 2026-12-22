import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { handler } from "@/lib/api";
import { operatorActorFor, requireOperator } from "@/lib/auth/operator";
import { platformOrgView } from "@/lib/platform/orgs";

/**
 * `PUT /api/admin/orgs/:idOrSlug/enterprise { terms, note }` (D59) — the terms
 * agreed with one merchant, or `terms: null` to withdraw the offer. Delegates to
 * `platform.setEnterpriseTerms` with the merchant as the operator actor's target,
 * exactly as suspension does. `?dryRun=1` shows the diff without writing.
 */
export const PUT = handler(async (req, { params }) => {
  const op = await requireOperator();
  const { id } = await params;
  const org = await platformOrgView(id);
  const outcome = await invokeAction("platform.setEnterpriseTerms", await req.json(), {
    actor: operatorActorFor(op, org.id, req),
    dryRun: new URL(req.url).searchParams.get("dryRun") === "1",
  });
  return NextResponse.json(outcome);
});
