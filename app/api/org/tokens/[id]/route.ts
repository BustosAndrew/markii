import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";

/** `DELETE /api/org/tokens/:id` — revoke (§16). */
export const DELETE = orgHandler(
  async (_req, { params, session }) => {
    const { id } = await params;
    const { result } = await invokeAction("tokens.revoke", { tokenId: id }, { actor: session.actor });
    return NextResponse.json(result);
  },
  { permission: "tokens.manage" },
);
