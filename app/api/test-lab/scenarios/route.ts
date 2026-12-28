import { NextResponse } from "next/server";
import { intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { listScenarios } from "@/lib/test-lab/queries";
import { SHOPPER_KEYS, SHOPPERS } from "@/lib/test-lab/types";

/** `GET /api/test-lab/scenarios` (§12): saved questions, and who can be shopping. */
export const GET = orgHandler(
  async (req, { orgId }) =>
    NextResponse.json({
      items: await listScenarios(orgId, intParam(new URL(req.url).searchParams, "siteId")),
      shoppers: SHOPPER_KEYS.map((key) => ({ id: key, name: SHOPPERS[key].name, about: SHOPPERS[key].about })),
    }),
  { permission: "catalog.read" },
);
