import { NextResponse } from "next/server";
import { authenticateCron } from "@/lib/cron/auth";
import { recordRun } from "@/lib/cron/runs";
import { cleanStorage } from "@/lib/storage/cleanup";

/**
 * `GET /api/cron/storage-cleanup` (§25) — deletes photos, exports and other
 * stored files that nothing uses any more (D71).
 *
 * If it never runs, files are kept and paid for longer. Mints no actor: it
 * changes nothing a merchant can see.
 */
export const runtime = "nodejs";
/** A sweep must never be cached — it is a mutation behind a GET. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const auth = authenticateCron(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, resolution: auth.resolution } },
      { status: auth.status },
    );
  }
  const query = new URL(request.url).searchParams;
  const stores = await recordRun(
    "storage-cleanup",
    request,
    () =>
      cleanStorage(new Date(), {
        orgId: query.get("orgId") || undefined,
        /** Counts what would go and deletes nothing. */
        dryRun: query.get("dryRun") === "1",
      }),
    (all) => all.flatMap((s) => (s.problem ? [s.problem] : [])),
  );
  return NextResponse.json({ ok: stores.every((s) => !s.problem), stores });
}
