import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";

/** One page is up to a minute of calls to Google. */
export const maxDuration = 300;

/** `POST /api/integrations/google/sync` (§8): one page of products. Delegates to `integrations.syncProducts` (§22 rule 1). */
export const POST = orgHandler(
  async (req, { session }) => {
    const body = (await req.json().catch(() => ({}))) as { cursor?: unknown } | null;
    const outcome = await invokeAction(
      "integrations.syncProducts",
      { provider: "google", ...(body?.cursor === undefined ? {} : { cursor: body.cursor }) },
      { actor: session.actor },
    );
    return NextResponse.json(outcome.result);
  },
  { permission: "catalog.write", orgWide: true },
);
