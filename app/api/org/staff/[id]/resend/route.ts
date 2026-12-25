import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";

/** `POST /api/org/staff/:id/resend` — email an open invitation again (§16). */
export const POST = orgHandler(
  async (_req, { params, session }) => {
    const { id } = await params;
    const { result } = await invokeAction("team.resendInvitation", { memberId: id }, { actor: session.actor });
    return NextResponse.json(result);
  },
  { permission: "org.staff" },
);
