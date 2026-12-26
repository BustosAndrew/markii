import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Discount } from "@/lib/api/commerce";

const updateDiscount = vi.fn(async (body: Record<string, unknown>) => ({ ok: true, result: body }));
vi.mock("@/lib/api/commerce", () => ({
  createDiscount: vi.fn(),
  deleteDiscount: vi.fn(),
  updateDiscount: (body: Record<string, unknown>) => updateDiscount(body),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { DiscountForm } from "./discount-form";

afterEach(() => {
  cleanup();
  updateDiscount.mockClear();
});

const discount = {
  id: 3, siteId: 1, code: "TEAONLY", title: "Tea", type: "percentage", percentageBps: 1000, valueMinor: null,
  appliesToScope: "products", appliesToIds: [5], renewingMemberships: "none", enabled: true,
  startsAt: null, endsAt: null, usageLimit: null,
} as unknown as Discount;

const save = async (change?: () => void) => {
  render(<DiscountForm mode="edit" discount={discount} sites={[]} currency="USD" canEdit />);
  change?.();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(updateDiscount).toHaveBeenCalled());
  return updateDiscount.mock.calls[0][0];
};

describe("DiscountForm", () => {
  it("saves what it does to a membership that renews, and warns that every payment is for good", async () => {
    const body = await save(() => {
      fireEvent.change(screen.getByLabelText("On memberships that renew"), { target: { value: "every" } });
      expect(screen.getByText(/keep it for as long as they stay/)).toBeTruthy();
    });
    expect(body).toMatchObject({ discountId: 3, renewingMemberships: "every" });
  });

  it("leaves a discount for certain products as it is", async () => {
    expect(await save()).not.toHaveProperty("appliesToScope");
  });

  it("does not offer the choice for free shipping, which a membership has none of", async () => {
    const body = await save(() => fireEvent.change(screen.getByLabelText("Type"), { target: { value: "free_shipping" } }));
    expect(screen.queryByLabelText("On memberships that renew")).toBeNull();
    expect(body).toMatchObject({ renewingMemberships: "none" });
  });
});
