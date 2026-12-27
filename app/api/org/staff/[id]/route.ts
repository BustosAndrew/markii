import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";

/**
 * `PATCH`/`DELETE /api/org/staff/:id` — change role or stores, remove, or cancel an invitation (§16).
 * `DELETE …?revokeTokens=true` also revokes the API tokens they created (D132).
 */

export const PATCH = orgHandler(
  async (req, { params, session }) => {
    const { id } = await params;
    const { result } = await invokeAction(
      "team.updateMember",
      { ...(await req.json()), memberId: id },
      { actor: session.actor },
    );
    return NextResponse.json(result);
  },
  { permission: "org.staff" },
);

export const DELETE = orgHandler(
  async (req, { params, session }) => {
    const { id } = await params;
    const revokeTokens = new URL(req.url).searchParams.get("revokeTokens") === "true";
    const { result } = await invokeAction("team.removeMember", { memberId: id, revokeTokens }, { actor: session.actor });
    return NextResponse.json(result);
  },
  { permission: "org.staff" },
);
