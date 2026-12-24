import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderDetail } from "@/lib/api/orders";

const server = vi.hoisted(() => ({
  getOrder: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock("@/lib/api/server", () => server);
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));

import OrderDetailPage from "@/app/(platform)/(dashboard)/dashboard/orders/[id]/page";

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
});

function sampleOrder(over: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: 42,
    siteId: 1,
    site: { id: 1, name: "Atelier", slug: "atelier" },
    customerId: 7,
    customer: { id: 7, email: "buyer@example.com", name: "Ada" },
    email: "buyer@example.com",
    status: "success",
    financialStatus: "paid",
    fulfillmentStatus: "unfulfilled",
    provider: "stripe",
    amountCents: 4500,
    refundedMinor: 0,
    currency: "USD",
    cancelledAt: null,
    language: null,
    txHash: null,
    createdAt: "2026-12-23T12:00:00.000Z",
    agent: { name: "Human", walletAddress: null },
    itemised: true,
    lines: [
      {
        id: 101,
        orderId: 42,
        productId: 10,
        variantId: null,
        title: "Workshop Pass",
        variantTitle: null,
        sku: null,
        quantity: 1,
        unitPriceMinor: 5000,
        subtotalMinor: 5000,
        discountMinor: 1000,
        taxMinor: 500,
        totalMinor: 4500,
        addOns: [],
        quantityRefunded: 0,
        quantityFulfilled: 0,
        quantityRefundable: 1,
        quantityUnfulfilled: 1,
        locationId: null,
        createdAt: "2026-12-23T12:00:00.000Z",
      },
      {
        id: 102,
        orderId: 42,
        productId: 11,
        variantId: null,
        title: "Bonus Zine",
        variantTitle: null,
        sku: null,
        quantity: 1,
        unitPriceMinor: 1500,
        subtotalMinor: 1500,
        discountMinor: 1500,
        taxMinor: 0,
        totalMinor: 0,
        addOns: [],
        quantityRefunded: 0,
        quantityFulfilled: 0,
        quantityRefundable: 1,
        quantityUnfulfilled: 1,
        locationId: null,
        createdAt: "2026-12-23T12:00:00.000Z",
      },
    ],
    refunds: [],
    fulfillments: [],
    downloads: [],
    licenceKeys: [],
    timeline: [
      {
        id: 1,
        orderId: 42,
        type: "refunded",
        message: "Refunded 2500 USD via Stripe on the stripe rail.",
        data: {
          membershipsShortened: [{ tierName: "Gold", endsAt: "2027-01-15T00:00:00.000Z" }],
          membershipsRevoked: 1,
          membershipTiersRevoked: ["Silver"],
        },
        visibility: "customer",
        actorType: "user",
        actorLabel: "David",
        createdAt: "2026-12-23T13:00:00.000Z",
      },
    ],
    totals: {
      subtotalMinor: 6000,
      discountMinor: 2000,
      taxMinor: 500,
      shippingMinor: 0,
      totalMinor: 4500,
      refundedMinor: 0,
      refundableMinor: 4500,
      currency: "USD",
    },
    ...over,
  } as OrderDetail;
}

const download: OrderDetail["downloads"][number] = {
  id: 5,
  fileName: "zine.pdf",
  sizeBytes: 2048,
  downloadsUsed: 1,
  downloadLimit: 3,
  expiresAt: null,
  revokedAt: null,
  revokedReason: null,
  lastDownloadedAt: null,
  redeemable: true,
  createdAt: "2026-12-23T12:00:00.000Z",
};

describe("OrderDetailPage", () => {
  it("shows per-line discount and tax, membership refund effects, and free-line refund hints", async () => {
    server.getOrder.mockResolvedValue(sampleOrder());
    server.getMe.mockResolvedValue({
      role: "owner",
      standing: { state: "active" },
    });

    render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));

    expect(screen.getByText(/−\$10\.00 discount/)).toBeTruthy();
    expect(screen.getByText(/\$5\.00 tax/)).toBeTruthy();
    expect(screen.getByText(/Membership shortened: Gold \(now ends/)).toBeTruthy();
    expect(screen.getByText(/Membership revoked: Silver/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "refund" } });
    expect(screen.getByText(/Up to 1 refundable · \$45\.00 paid/)).toBeTruthy();
    expect(screen.getByText(/Free line — cannot be refunded on its own\./)).toBeTruthy();
  });

  it("hides order actions for read-only staff", async () => {
    server.getOrder.mockResolvedValue(sampleOrder());
    server.getMe.mockResolvedValue({
      role: "viewer",
      standing: { state: "active" },
    });

    render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));

    expect(screen.queryByLabelText("Action")).toBeNull();
    expect(screen.getByText(/Order actions are unavailable/)).toBeTruthy();
  });

  it.each([
    ["viewer", "active", false],
    ["owner", "expired", false],
    ["commerce_manager", "active", true],
  ])("shows a %s on an %s account the download, with controls: %s", async (role, state, controls) => {
    server.getOrder.mockResolvedValue(sampleOrder({ downloads: [download] }));
    server.getMe.mockResolvedValue({ role, standing: { state } });

    render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));

    expect(screen.getByText("zine.pdf")).toBeTruthy();
    expect(screen.getByText(/1 of 3 downloads used/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reissue download" }) !== null).toBe(controls);
    expect(screen.queryByRole("button", { name: "Revoke download" }) !== null).toBe(controls);
    expect(screen.queryByLabelText("Revoke reason") !== null).toBe(controls);
  });
});
