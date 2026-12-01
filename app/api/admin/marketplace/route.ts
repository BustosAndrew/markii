import { NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { requireOperator } from "@/lib/auth/operator";
import { reviewQueue } from "@/lib/marketplace/queries";

const STATUSES = ["draft", "pending", "listed", "rejected", "delisted"] as const;

/**
 * `GET /api/admin/marketplace?status=` (D54) — theme listings for review,
 * waiting ones first. Operator-only, like the rest of `/api/admin`.
 */
export const GET = handler(async (req) => {
  await requireOperator();
  const raw = new URL(req.url).searchParams.get("status");
  const status = STATUSES.find((s) => s === raw);
  return NextResponse.json({ items: await reviewQueue(status) });
});
