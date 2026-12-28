import { NextResponse } from "next/server";
import { intParam, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { listRuns } from "@/lib/test-lab/queries";

/** `GET /api/test-lab/runs` (§12): past results, newest first. */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    const { page, limit, offset } = pagination(sp);
    const { items, total } = await listRuns(orgId, {
      siteId: intParam(sp, "siteId"),
      scenarioId: intParam(sp, "scenarioId"),
      limit,
      offset,
    });
    return NextResponse.json({ items, total, page, limit });
  },
  { permission: "catalog.read" },
);
