import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";

/** `PATCH`/`DELETE /api/org/staff/:id` — change role or stores, remove, or cancel an invitation (§16). */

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
  async (_req, { params, session }) => {
    const { id } = await params;
    const { result } = await invokeAction("team.removeMember", { memberId: id }, { actor: session.actor });
    return NextResponse.json(result);
  },
  { permission: "org.staff" },
);
