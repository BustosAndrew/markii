import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";

/**
 * `POST /api/org/staff/invite` — `201` with `status: "invited"` (§16).
 *
 * Delegates to `team.invite`, which emails them and reports in
 * `invitationEmail` whether a mail provider actually accepted it.
 */
export const POST = orgHandler(
  async (req, { session }) => {
    const { result } = await invokeAction("team.invite", await req.json(), { actor: session.actor });
    return NextResponse.json(result, { status: 201 });
  },
  { permission: "org.staff" },
);
