import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderDetail } from "@/lib/api/orders";

const server = vi.hoisted(() => ({
  getOrder: vi.fn(),
  getMe: vi.fn(),
}));
const api = vi.hoisted(() => ({ invokeAction: vi.fn(), dryRunAction: vi.fn() }));
vi.mock("@/lib/api/server", () => server);
vi.mock("@/lib/api/actions", async (real) => ({ ...(await real<object>()), ...api }));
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
    customerErased: false,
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
    disputes: [],
    fulfillments: [],
    downloads: [],
    licenceKeys: [],
    licenceKeysOwed: [],
    timeline: [
      {
        id: 1,
        orderId: 42,
        type: "refunded",
        message: "Refunded $25.00 via Stripe on the stripe rail.",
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
  fileDeleted: false,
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

  const dispute: OrderDetail["disputes"][number] = {
    id: "dp_1",
    state: "needs_reply",
    inquiry: false,
    appeal: false,
    reason: "The customer says they did not make this payment.",
    amountMinor: 4500,
    currency: "USD",
    replyBy: "2027-01-09T23:59:59.000Z",
    canReply: true,
    reply: { inMarkii: false, url: "https://dashboard.stripe.com/acct_1/payments/pi_1" },
    livemode: true,
    openedAt: "2026-12-24T12:00:00.000Z",
  };
  const show = async (d: Partial<typeof dispute>) => {
    server.getOrder.mockResolvedValue(sampleOrder({ disputes: [{ ...dispute, ...d }] }));
    server.getMe.mockResolvedValue({ role: "viewer", standing: { state: "active" } });
    render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));
  };

  it("shows where to send it and the delivery option bought (D88)", async () => {
    server.getMe.mockResolvedValue({ org: { id: "o1" }, permissions: ["commerce.read"], stepUp: null });
    server.getOrder.mockResolvedValue(
      sampleOrder({
        shippingAddress: { name: "Ada Lovelace", line1: "1 Test St", line2: "Flat 2", city: "Denver", province: "CO", postalCode: "80202", country: "US", phone: "+1 303 555 0100" },
        shippingMethod: "Express",
      }),
    );
    render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));
    for (const text of ["Ada Lovelace", "Flat 2", "Denver, CO 80202", "United States", "Express"]) {
      expect(document.body.textContent).toContain(text);
    }
  });

  describe("correcting the email and delivery address (D103)", () => {
    const address = { name: "Ada", line1: "1 Test St", line2: null, city: "Denver", province: "CO", postalCode: "80202", country: "US", phone: null };
    const open = async (over: Partial<OrderDetail> = {}, role = "owner") => {
      server.getOrder.mockResolvedValue(sampleOrder({ customerId: null, customer: null, email: "typo@example.com", shippingAddress: address, ...over }));
      server.getMe.mockResolvedValue({ role, standing: { state: "active" } });
      render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));
    };
    const button = (name: RegExp) => screen.queryByRole("button", { name });
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

    it("changes the email and sends the receipt again unless told not to", async () => {
      api.invokeAction.mockResolvedValue({ ok: true, dryRun: false, result: {} });
      await open();
      fireEvent.click(button(/Change email/)!);
      fireEvent.change(screen.getByLabelText("Email for this order"), { target: { value: "right@example.com" } });
      save();
      await waitFor(() =>
        expect(api.invokeAction).toHaveBeenCalledWith("orders.updateContact", { orderId: 42, email: "right@example.com", sendReceipt: true }, undefined),
      );
      await waitFor(() => expect(button(/Change email/)).toBeTruthy());
    });

    it("sends the whole address, and shows why it was refused", async () => {
      api.invokeAction.mockRejectedValue(new Error("Nothing on this order is still to be sent"));
      await open();
      fireEvent.click(button(/Change address/)!);
      expect(document.body.textContent).toContain("tax and delivery already charged stay the same");
      fireEvent.change(screen.getByLabelText("Address"), { target: { value: "9 Right Road" } });
      save();
      await waitFor(() => expect(screen.getByText(/still to be sent/)).toBeTruthy());
      expect(api.invokeAction.mock.calls[0][1]).toMatchObject({ orderId: 42, shippingAddress: { line1: "9 Right Road", city: "Denver", province: "CO", country: "US" } });
      expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("9 Right Road");
    });

    it("offers each only where it can work", async () => {
      await open({ lines: sampleOrder().lines.map((l) => ({ ...l, quantityUnfulfilled: 0 })) });
      expect([!!button(/Change email/), !!button(/Change address/)]).toEqual([true, false]);
      cleanup();
      await open({ cancelledAt: "2026-12-24T12:00:00.000Z" });
      expect(button(/Change address/)).toBeNull();
      fireEvent.click(button(/Change email/)!);
      expect(screen.queryByLabelText("Send the receipt again")).toBeNull();
      cleanup();
      await open({}, "viewer");
      expect([button(/Change email/), button(/Change address/)]).toEqual([null, null]);
      cleanup();
      await open({ email: null, customerErased: true });
      expect([button(/an email/), button(/Change address/)]).toEqual([null, null]);
    });

    it("says where a member's emails go when the order has another address", async () => {
      await open({ customerId: 7, customer: { id: 7, email: "ada@example.com", name: "Ada" }, email: "work@example.com" });
      expect(document.body.textContent).toContain("Emails about this order go to work@example.com.");
    });
  });

  describe("erasing the buyer (D100)", () => {
    const open = async (over: Partial<OrderDetail>, role = "owner") => {
      server.getOrder.mockResolvedValue(sampleOrder({ customerId: null, customer: null, email: "guest@example.com", ...over }));
      server.getMe.mockResolvedValue({ role, standing: { state: "active" } });
      render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));
    };
    const button = () => screen.queryByRole("button", { name: /Erase this customer/ });

    it("previews a guest, then erases them from their order", async () => {
      const result = { customerId: null, renewalsEnded: 0, orders: 3, orderDetails: "removed" };
      api.dryRunAction.mockResolvedValue({ ok: true, dryRun: true, result });
      api.invokeAction.mockResolvedValue({ ok: true, dryRun: false, result });
      await open({});
      fireEvent.click(button()!);
      const dialog = within(await screen.findByRole("dialog"));
      expect(dialog.getByText(/removes guest@example.com from this store/)).toBeTruthy();
      expect(dialog.getByText(/come off 3 past orders/)).toBeTruthy();
      expect(api.invokeAction).not.toHaveBeenCalled();
      fireEvent.click(dialog.getByRole("button", { name: /Erase this customer/ }));
      await waitFor(() =>
        expect(api.invokeAction).toHaveBeenCalledWith("customers.eraseByOrder", { orderId: 42, keepOrderDetails: false }),
      );
    });

    it("says they were erased, not that an agent bought it, and has nothing left to erase", async () => {
      await open({ email: null, customerErased: true, shippingAddress: { line1: "", city: "", province: "CO", country: "US" } });
      expect(screen.getByText(/details were erased/)).toBeTruthy();
      expect(screen.queryByText(/placed by an agent/)).toBeNull();
      expect(screen.getByText("United States")).toBeTruthy();
      expect(button()).toBeNull();
    });

    it("is not offered to a viewer", async () => {
      await open({}, "viewer");
      expect(button()).toBeNull();
    });
  });

  describe("licence keys (D97)", () => {
    const key = (id: number, over = {}) => ({ id, key: `KEY-${id}`, productId: 10, orderLineId: 101, assignedAt: "2026-12-23T12:00:00.000Z", revokedAt: null, ...over });
    const open = async (over: Partial<OrderDetail>, role = "owner") => {
      server.getOrder.mockResolvedValue(sampleOrder(over));
      server.getMe.mockResolvedValue({ role, standing: { state: "active" } });
      api.invokeAction.mockResolvedValue({ ok: true, result: {} });
      render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));
    };
    const three = () => {
      const [line] = sampleOrder().lines;
      return { lines: [{ ...line, quantity: 3, quantityRefundable: 3 }], licenceKeys: [key(1), key(2), key(3, { revokedAt: "2026-12-24T12:00:00.000Z" })] };
    };

    it("lets the merchant pick the keys only while the customer keeps some, and sends the pick", async () => {
      await open(three());
      fireEvent.change(screen.getByLabelText("Action"), { target: { value: "refund" } });
      const units = screen.getByRole("spinbutton");
      expect(screen.queryByRole("checkbox", { name: "KEY-1" })).toBeNull();
      fireEvent.change(units, { target: { value: "1" } });
      fireEvent.click(screen.getByRole("checkbox", { name: "KEY-1" }));
      expect(screen.queryByRole("checkbox", { name: "KEY-3" }), "already taken back").toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /refund/i }));
      fireEvent.click(await screen.findByRole("button", { name: "Issue refund" }));
      await waitFor(() => expect(api.invokeAction).toHaveBeenCalled());
      expect(api.invokeAction.mock.calls[0]).toMatchObject(["orders.refund", { lines: [{ orderLineId: 101, quantity: 1 }], licenceKeyIds: [1] }]);
    });

    it("sells a taken-back key again only after asking", async () => {
      await open(three());
      fireEvent.click(screen.getByRole("button", { name: "Sell again" }));
      expect(api.invokeAction).not.toHaveBeenCalled();
      expect(screen.getByText(/Switch it off for this customer/)).toBeTruthy();
      fireEvent.click(screen.getAllByRole("button", { name: "Sell again" }).at(-1)!);
      await waitFor(() => expect(api.invokeAction.mock.calls[0]?.slice(0, 2)).toEqual(["delivery.resellLicenceKey", { licenceKeyId: 3 }]));
    });

    it("says what the order is owed, and offers a viewer no buttons", async () => {
      await open({ licenceKeysOwed: [{ orderLineId: 101, productId: 10, productName: "Desk App", units: 2 }] }, "viewer");
      expect(document.body.textContent).toContain("still owed 2 licence keys");
      expect(screen.getByRole("link", { name: "Desk App" }).getAttribute("href")).toBe("/dashboard/products/10");
      expect(screen.queryByRole("button", { name: "I sent them myself" })).toBeNull();
    });
  });

  describe("shipments (D98)", () => {
    const shipment = (over = {}) => ({
      id: 5, orderId: 42, status: "shipped" as const, trackingNumber: "WRONG1", carrier: "UPS", trackingUrl: null,
      notifiedCustomer: true, note: null, lines: [{ id: 1, fulfillmentId: 5, orderLineId: 101, quantity: 1 }],
      trackingVerified: false, createdAt: "2026-12-24T12:00:00.000Z", updatedAt: "2026-12-24T12:00:00.000Z", ...over,
    });
    async function show(over = {}, role = "owner") {
      server.getMe.mockResolvedValue({ role, standing: { state: "active" } });
      server.getOrder.mockResolvedValue(sampleOrder({ fulfillments: [shipment(over)] }));
      api.invokeAction.mockResolvedValue({ ok: true });
      render(await OrderDetailPage({ params: Promise.resolve({ id: "42" }) }));
    }

    it("corrects a wrong tracking number, and emails nobody unless asked", async () => {
      await show();
      expect(screen.getByText("1 × Workshop Pass")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      fireEvent.change(document.getElementById("shipment-5-tracking")!, { target: { value: " RIGHT1 " } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(api.invokeAction).toHaveBeenCalled());
      expect(api.invokeAction.mock.calls[0].slice(0, 2)).toEqual([
        "orders.updateShipment",
        { fulfillmentId: 5, status: "shipped", carrier: "UPS", trackingNumber: "RIGHT1", trackingUrl: null, note: null, notifyCustomer: false },
      ]);
    });

    it("cancels a shipment only after asking", async () => {
      await show();
      fireEvent.click(screen.getByRole("button", { name: "Cancel shipment" }));
      expect(api.invokeAction).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
      await waitFor(() => expect(api.invokeAction).toHaveBeenCalled());
      expect(api.invokeAction.mock.calls[0].slice(0, 2)).toEqual(["orders.cancelShipment", { fulfillmentId: 5 }]);
    });

    it("offers nothing on a cancelled one, or to a viewer", async () => {
      await show({ status: "cancelled" });
      expect(screen.getByText("Cancelled")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
      cleanup();
      await show({}, "viewer");
      expect(screen.getByText("Shipped")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel shipment" })).toBeNull();
    });
  });

  it("shows a dispute with its deadline, and where to reply", async () => {
    await show({});
    expect(screen.getByText("Reply by 9 January 2027, 23:59 UTC")).toBeTruthy();
    expect(screen.getByText(/did not make this payment/)).toBeTruthy();
    expect(screen.getByText(/taken this money out of your balance/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reply to this dispute" }).getAttribute("href")).toBe("/dashboard/orders/disputes/dp_1");
    expect(screen.getByRole("link", { name: "Open in Stripe" }).getAttribute("href")).toBe(dispute.reply.url);
  });

  it("does not say a bank's question took money", async () => {
    await show({ inquiry: true });
    expect(screen.getByText(/No money has been taken/)).toBeTruthy();
    expect(screen.queryByText(/out of your balance/)).toBeNull();
  });

  it("asks for nothing once a dispute is over, and links Markii Payments to its own page", async () => {
    await show({ state: "lost", replyBy: null, canReply: false, reply: { inMarkii: true, url: "/dashboard/payments" } });
    expect(screen.getByText("Lost")).toBeTruthy();
    expect(screen.queryByText(/Reply by/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Reply to this dispute" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open your Stripe account" }).getAttribute("href")).toBe("/dashboard/payments");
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
