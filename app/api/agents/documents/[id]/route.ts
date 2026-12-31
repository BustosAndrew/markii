import { NextResponse } from "next/server";
import { z } from "zod";
import { notFound, unauthorized } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { DOCUMENT_ID, documentUrl, finishDocument } from "@/lib/ops-agents/documents/store";
import { CHAT_DOCUMENT_TYPES } from "@/lib/upload-limits";

/**
 * `POST /api/agents/documents/:id` (§27, D176) — reads a document that has
 * arrived, and answers with what a message sends to attach it. A file nobody
 * can read is refused here, while the person is still looking at it.
 */
const body = z.object({ name: z.string().trim().min(1).max(200) }).strict();

/** A long PDF takes some seconds to read. */
export const maxDuration = 120;

export const POST = orgHandler(
  async (req, { params, orgId, session }) => {
    if (!session.user) throw unauthorized("Merchant agents are used from the dashboard.");
    const { id } = await params;
    if (!DOCUMENT_ID.test(id)) throw notFound("Document");
    const { name } = body.parse(await req.json());
    const doc = await finishDocument({ orgId, userId: session.user.id }, id, name);
    return NextResponse.json(
      {
        url: documentUrl(id),
        mediaType: CHAT_DOCUMENT_TYPES[id.slice(id.lastIndexOf(".") + 1)].mediaType,
        name: doc.name,
        label: doc.label,
        size: doc.size,
        hasText: doc.text !== "",
      },
      { headers: { "cache-control": "no-store" } },
    );
  },
  { permission: ["catalog.write", "cms.write"] },
);
