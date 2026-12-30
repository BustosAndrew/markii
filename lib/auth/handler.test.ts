import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const guard = vi.hoisted(() => ({ assertAccountStanding: vi.fn() }));
const auth = vi.hoisted(() => ({ role: "owner" }));
vi.mock("../billing/standing-guard", () => guard);
vi.mock("./session", () => ({
  requireAuthContext: async () => ({ role: auth.role, storeIds: "all", org: { id: "org_1" }, actor: { id: "u1" } }),
}));
vi.mock("./token-rate-limit", () => ({
  consumeTokenBudget: async () => null,
  withTokenBudget: (res: Response) => res,
}));

import { ApiError } from "../api";
import { orgHandler } from "./handler";

const call = async (method: string, options: Parameters<typeof orgHandler>[1], path = "/api/products") => {
  const ran = vi.fn(async () => Response.json({ ok: true }));
  const res = await orgHandler(ran, options)(new Request(`http://x${path}`, { method }), { params: Promise.resolve({}) });
  return { status: res.status, ran: ran.mock.calls.length };
};

describe("an account hold on a route", () => {
  beforeEach(() => {
    auth.role = "owner";
    guard.assertAccountStanding.mockReset().mockRejectedValue(new ApiError("TRIAL_ENDED", 402, "held"));
  });

  it("stops a write and never a read", async () => {
    expect(await call("POST", {})).toEqual({ status: 402, ran: 0 });
    expect(await call("DELETE", {})).toEqual({ status: 402, ran: 0 });
    expect(await call("GET", {})).toEqual({ status: 200, ran: 1 });
  });

  it("takes any one of several permissions, and none of them is a refusal", async () => {
    guard.assertAccountStanding.mockResolvedValue(undefined);
    const either = { permission: ["catalog.write", "cms.write"] };
    // A developer edits the design and not the catalogue, and both use photos.
    auth.role = "developer";
    expect(await call("POST", { permission: "catalog.write" })).toEqual({ status: 403, ran: 0 });
    expect(await call("POST", either)).toEqual({ status: 200, ran: 1 });
    auth.role = "viewer";
    expect(await call("POST", either)).toEqual({ status: 403, ran: 0 });
    auth.role = "owner";
    expect(await call("POST", { permission: [] })).toEqual({ status: 403, ran: 0 });
  });

  it("lets a preview run, still behind its permission", async () => {
    expect(await call("POST", { permission: "commerce.read", previewOnly: true })).toEqual({ status: 200, ran: 1 });
    auth.role = "viewer";
    expect(await call("POST", { permission: "commerce.write", previewOnly: true })).toEqual({ status: 403, ran: 0 });
  });

  it("asks about standing as a deadline that does not wait for the bill, where the route says so (D165)", async () => {
    await call("POST", {});
    expect(guard.assertAccountStanding).toHaveBeenLastCalledWith("org_1", expect.any(String), { openOnBillingHold: undefined });
    guard.assertAccountStanding.mockResolvedValue(undefined);
    expect(await call("POST", { openOnBillingHold: true })).toEqual({ status: 200, ran: 1 });
    expect(guard.assertAccountStanding).toHaveBeenLastCalledWith("org_1", expect.any(String), { openOnBillingHold: true });
  });

  /** Each of these was checked to write nothing. Adding one here means checking the same. */
  it("counts exactly these routes as previews", () => {
    const root = join(process.cwd(), "app", "api");
    const previews = (readdirSync(root, { recursive: true }) as string[])
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f.endsWith("route.ts") && readFileSync(join(root, f), "utf8").includes("previewOnly"));
    expect(previews.sort()).toEqual(["discounts/validate/route.ts", "tax/calculate/route.ts"]);
    const onHold = (readdirSync(root, { recursive: true }) as string[])
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f.endsWith("route.ts") && readFileSync(join(root, f), "utf8").includes("openOnBillingHold"));
    expect(onHold).toEqual(["disputes/[id]/files/route.ts"]);
  });
});
