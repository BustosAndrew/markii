import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { listChannels } from "@/lib/channels";

/** `GET /api/channels` (§10): every channel with its status now, for the stores the caller can reach. */
export const GET = orgHandler(
  async (_req, { session }) => NextResponse.json({ items: await listChannels(session.org) }, { headers: { "cache-control": "no-store" } }),
  { permission: "catalog.read" },
);
