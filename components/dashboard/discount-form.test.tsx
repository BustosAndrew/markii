import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Discount } from "@/lib/api/commerce";
import type { Site } from "@/lib/api/types";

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
  id: 3, siteId: 1, code: "TEAONLY", title: "Tea", type: "percentage", percentageBps: 1000, currency: "USD", valueMinor: null,
  appliesToScope: "products", appliesToIds: [5], renewingMemberships: "none", enabled: true,
  startsAt: null, endsAt: null, usageLimit: null,
} as unknown as Discount;

const save = async (change?: () => void) => {
  render(<DiscountForm mode="edit" discount={discount} sites={[]} canEdit />);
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

  it("limits how often one customer can use it, and says how a customer is recognised", async () => {
    const body = await save(() => {
      fireEvent.change(screen.getByLabelText("Uses per customer (optional)"), { target: { value: "1" } });
      expect(screen.getByText(/different address counts as someone new/)).toBeTruthy();
    });
    expect(body).toMatchObject({ usageLimitPerCustomer: 1, usageLimit: null });
  });

  it("keeps a limit per customer that was already set", async () => {
    render(<DiscountForm mode="edit" discount={{ ...discount, usageLimitPerCustomer: 2 }} sites={[]} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDiscount).toHaveBeenCalled());
    expect(updateDiscount.mock.calls[0][0]).toMatchObject({ usageLimitPerCustomer: 2 });
  });

  it("saves a fixed amount in the currency picked for it", async () => {
    const yen = { ...discount, type: "fixed", percentageBps: null, valueMinor: 500, currency: "JPY" } as Discount;
    const sites = [{ id: 1, name: "Shop", currencies: ["USD", "JPY"] }] as Site[];
    render(<DiscountForm mode="edit" discount={yen} sites={sites} canEdit />);
    expect((screen.getByLabelText("Amount off (JPY)") as HTMLInputElement).value).toBe("500");
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "USD" } });
    fireEvent.change(screen.getByLabelText("Amount off (USD)"), { target: { value: "5.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDiscount).toHaveBeenCalled());
    expect(updateDiscount.mock.calls[0][0]).toMatchObject({ currency: "USD", valueMinor: 500 });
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

describe("discount dates", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  const box = (label: RegExp) => screen.getByLabelText<HTMLInputElement>(label);
  const save = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDiscount).toHaveBeenCalled());
    return updateDiscount.mock.lastCall![0];
  };

  // January 5, midnight to the last second, as the merchant's own browser saved it.
  const zones: [string, string, string][] = [
    ["America/Los_Angeles", "2026-01-05T08:00:00.000Z", "2026-01-06T07:59:59.000Z"],
    ["Asia/Tokyo", "2026-01-04T15:00:00.000Z", "2026-01-05T14:59:59.000Z"],
  ];

  it.each(zones)("shows the days that were picked and saves them unchanged: %s", async (tz, startsAt, endsAt) => {
    process.env.TZ = tz;
    render(<DiscountForm mode="edit" discount={{ ...discount, startsAt, endsAt }} sites={[]} canEdit />);
    expect([box(/Starts/).value, box(/Ends/).value]).toEqual(["2026-01-05", "2026-01-05"]);
    expect(await save()).toMatchObject({ startsAt, endsAt });
  });

  it.each(zones)("saves a changed end as the end of that day, and leaves the start alone: %s", async (tz, startsAt, endsAt) => {
    process.env.TZ = tz;
    render(<DiscountForm mode="edit" discount={{ ...discount, startsAt, endsAt }} sites={[]} canEdit />);
    fireEvent.change(box(/Ends/), { target: { value: "2026-01-06" } });
    const nextDay = new Date(new Date(endsAt).getTime() + 24 * 60 * 60 * 1000).toISOString();
    expect(await save()).toMatchObject({ startsAt, endsAt: nextDay });
  });

  it("keeps a time of day set outside this form, and clears a date that is emptied", async () => {
    process.env.TZ = "America/Los_Angeles";
    const startsAt = "2026-01-05T20:30:00.000Z";
    render(<DiscountForm mode="edit" discount={{ ...discount, startsAt, endsAt: zones[0][2] }} sites={[]} canEdit />);
    fireEvent.change(box(/Ends/), { target: { value: "" } });
    expect(await save()).toMatchObject({ startsAt, endsAt: null });
  });

  it("moves from the server's day to the merchant's without an error", async () => {
    const [tz, startsAt, endsAt] = zones[0];
    const page = <DiscountForm mode="edit" discount={{ ...discount, startsAt, endsAt }} sites={[]} canEdit />;
    const errors: unknown[] = [];
    const host = document.body.appendChild(document.createElement("div"));
    process.env.TZ = "UTC";
    host.innerHTML = renderToString(page);
    process.env.TZ = tz;
    const root = await act(async () =>
      hydrateRoot(host, page, { onRecoverableError: (error) => errors.push(error) }),
    );
    expect(errors).toEqual([]);
    expect(box(/Ends/).value).toBe("2026-01-05");
    act(() => root.unmount());
    host.remove();
  });
});
