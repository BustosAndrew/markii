import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PlatformOrgView } from "@/lib/api/admin";
import { PlanForm } from "./plan-form";

const save = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/admin", () => ({ setPlatformPlan: save }));

afterEach(() => {
  cleanup();
  save.mockReset();
});

const org = (over: Partial<PlatformOrgView> = {}) =>
  ({
    id: "org_1",
    name: "Harbor",
    planId: "starter",
    planGivenAt: null,
    paidPlan: null,
    freeTrialEndsAt: "2020-01-01T00:00:00.000Z",
    enterpriseTerms: null,
    ...over,
  }) as PlatformOrgView;

it("gives the plan picked, and says a paid one is not renewed before it does", async () => {
  save.mockResolvedValue({ ok: true });
  render(<PlanForm org={org({ paidPlan: { endsAt: null } })} />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "enterprise" } });
  expect(screen.getByText(/50 stores and 1,000 GB/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Give plan at no charge" }));
  expect(screen.getByText(/nothing is charged\. The plan they pay for is not renewed/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Give plan" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledWith("org_1", "enterprise", undefined));
});

it("warns that the stores go offline before it stops giving the plan", async () => {
  save.mockResolvedValue({ ok: true });
  render(<PlanForm org={org({ planId: "scale", planGivenAt: "2026-12-31T00:00:00.000Z" })} />);
  expect((screen.getByRole("button", { name: "Give plan at no charge" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Stop giving it" }));
  expect(screen.getByText(/their stores go offline until they choose one/)).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "Stop giving it" }).at(-1)!);
  await vi.waitFor(() => expect(save).toHaveBeenCalledWith("org_1", null, undefined));
});
