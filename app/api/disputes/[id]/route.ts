import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { getIntegration } from "@/lib/integrations";
import { findDispute, listedDispute } from "@/lib/payments/disputes";

/** `GET /api/disputes/:id` (§20, D165) — one dispute, as the list has it. Its evidence is `./evidence`. */
export const GET = orgHandler(
  async (_req, { params, orgId }) => {
    const found = await findDispute(orgId, (await params).id);
    return NextResponse.json(listedDispute(found, (await getIntegration(orgId, "stripe"))?.config.managedAccountId));
  },
  { permission: "commerce.read" },
);
