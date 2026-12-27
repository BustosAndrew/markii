import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RailStatus } from "@/lib/api/payments";

const disconnectRail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/payments", async (original) => ({
  ...(await original<typeof import("@/lib/api/payments")>()),
  disconnectRail,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import { PaymentsPanel } from "./payments-panel";

afterEach(cleanup);
beforeEach(() => {
  disconnectRail.mockReset();
  disconnectRail.mockResolvedValue({ status: "not_connected", managed: null, renewingMembers: 0, renewalsEnded: 0 });
});

const connected: RailStatus = {
  rail: "stripe", status: "connected", canAcceptPayments: true, accountId: "acct_1", chargesEnabled: true,
  payoutsEnabled: true, requirementsDue: [], managed: null,
};
const show = (stripe: Partial<RailStatus>) =>
  render(
    <PaymentsPanel
      initial={{ rails: [{ ...connected, ...stripe }], stores: [] } as never}
      canEdit
      canOpenAccount
      readOnlyReason=""
    />,
  );
/** The page's own button, then the dialog's. */
const openDialog = () => fireEvent.click(screen.getAllByRole("button", { name: /^Disconnect/ })[0]);
const confirm = () => fireEvent.click(screen.getAllByRole("button", { name: /^Disconnect/ }).at(-1)!);

describe("disconnecting Stripe with members still renewing (D138)", () => {
  it("says how many there are, and keeps them unless told otherwise", async () => {
    show({ renewingMembers: 3 });
    openDialog();
    expect(screen.getByText(/3 memberships still renew/)).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Keep them renewing/ }) as HTMLInputElement).checked).toBe(true);
    confirm();
    await waitFor(() => expect(disconnectRail).toHaveBeenCalledWith("stripe", "keep"));
  });

  it("ends them when that is chosen", async () => {
    show({ renewingMembers: 1 });
    openDialog();
    expect(screen.getByText(/1 membership still renews/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /End them/ }));
    confirm();
    await waitFor(() => expect(disconnectRail).toHaveBeenCalledWith("stripe", "end"));
  });

  it("asks nothing when nobody renews", async () => {
    show({ renewingMembers: 0 });
    openDialog();
    expect(screen.queryByRole("radio")).toBeNull();
    confirm();
    await waitFor(() => expect(disconnectRail).toHaveBeenCalledWith("stripe", "keep"));
  });

  it("goes on saying so afterwards, while Stripe is still charging them", () => {
    show({ status: "not_connected", canAcceptPayments: false, accountId: null, renewingMembers: 2 });
    expect(screen.getByText(/2 memberships still renew/).textContent).toMatch(/still charging for them/);
  });
});
