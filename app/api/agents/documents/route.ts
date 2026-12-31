import { NextResponse } from "next/server";
import { z } from "zod";
import { unauthorized } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { startDocument } from "@/lib/ops-agents/documents/store";

/**
 * `POST /api/agents/documents` (§27, D176) — a link the browser `PUT`s one
 * document to, for the Brand or Catalog agent to read. Then
 * `POST /api/agents/documents/:id` opens it.
 */
const body = z.object({ name: z.string().trim().min(1).max(200), sizeBytes: z.number().int().positive() }).strict();

export const POST = orgHandler(
  async (req, { orgId, session }) => {
    if (!session.user) throw unauthorized("Merchant agents are used from the dashboard.");
    const input = body.parse(await req.json());
    return NextResponse.json(await startDocument({ orgId, userId: session.user.id }, input), { status: 201, headers: { "cache-control": "no-store" } });
  },
  // As for the pictures a message carries.
  { permission: ["catalog.write", "cms.write"] },
);
