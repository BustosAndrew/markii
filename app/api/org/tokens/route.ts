import { and, asc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";
import { tokenExpired } from "@/lib/auth/token-state";
import { apiTokens, db, type ApiToken } from "@/lib/db";

/** `GET`/`POST /api/org/tokens` — scoped API/MCP tokens (§16, §22 rule 6). */

function serializeToken(t: ApiToken) {
  return {
    id: t.id,
    label: t.label,
    role: t.role,
    // The prefix identifies a token in a list; it does not authenticate one.
    prefix: t.prefix,
    storeIds: t.storeIds,
    /** Who made it: a member's `userId`, or null when another token did. */
    createdByUserId: t.createdByUserId,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
    /** Null: it works until it is revoked. */
    expiresAt: t.expiresAt?.toISOString() ?? null,
    /** Still listed, so a merchant can see why something stopped working. */
    expired: tokenExpired(t),
  };
}

export const GET = orgHandler(
  async (_req, { orgId }) => {
    const rows = await db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.orgId, orgId), isNull(apiTokens.revokedAt)))
      .orderBy(asc(apiTokens.createdAt));
    return NextResponse.json({ items: rows.map(serializeToken) });
  },
  { permission: "tokens.manage" },
);

/** Delegates to `tokens.create`: a person with a fresh second factor, never another token. */
export const POST = orgHandler(
  async (req, { session }) => {
    const { result } = await invokeAction("tokens.create", await req.json(), { actor: session.actor });
    return NextResponse.json(result, { status: 201 });
  },
  { permission: "tokens.manage" },
);
