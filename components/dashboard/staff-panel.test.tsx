import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ScopedToken, StaffMember } from "@/lib/api/org";
import { StaffPanel } from "./staff-panel";

const api = vi.hoisted(() => ({ inviteStaff: vi.fn(), resendInvitation: vi.fn(), deleteStaff: vi.fn(), updateStaff: vi.fn(), transferOwnership: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/org", async (original) => ({ ...(await original<object>()), ...api }));

const member = (over: Partial<StaffMember>): StaffMember => ({
  id: "stf_1", orgId: "org_1", userId: "", name: "", email: "sam@example.com",
  role: "viewer", storeIds: "all", status: "invited", lastActiveAt: null, ...over,
});
const show = (staff: StaffMember[], callerRole: "owner" | "administrator" = "owner", tokens: ScopedToken[] = []) =>
  render(
    <StaffPanel staff={staff} seatLimit={5} currentUserId="u_owner" callerRole={callerRole} callerStoreIds="all" sites={[]} tokens={tokens} />,
  );
const invite = () => {
  fireEvent.change(screen.getByLabelText("Invite by email"), { target: { value: "sam@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
};

afterEach(() => {
  cleanup();
  Object.values(api).forEach((fn) => fn.mockReset());
});

it("claims the email went only when a provider accepted it", async () => {
  api.inviteStaff.mockResolvedValue({ ...member({}), inviteUrl: "https://m.test/invite/stf_1", invitationEmail: { sent: true } });
  show([]);
  invite();
  expect(await screen.findByText("Invitation sent to sam@example.com.")).toBeTruthy();
});

it("hands over the link when the email did not go", async () => {
  api.inviteStaff.mockResolvedValue({
    ...member({}), inviteUrl: "https://m.test/invite/stf_1", invitationEmail: { sent: false, reason: "x" },
  });
  show([]);
  invite();
  expect(await screen.findByText("https://m.test/invite/stf_1")).toBeTruthy();
  expect(screen.queryByText(/Invitation sent/)).toBeNull();
});

it("offers send again for an open invitation, and not for someone who joined", async () => {
  api.resendInvitation.mockResolvedValue({ ...member({}), inviteUrl: "u", invitationEmail: { sent: true } });
  const { unmount } = show([member({})]);
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledWith("stf_1"));
  unmount();
  show([member({ status: "active", userId: "u_2" })]);
  expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
});

it("lets the owner hand the account to someone who has joined, after saying what that means", async () => {
  api.transferOwnership.mockResolvedValue({});
  show([member({ status: "active", userId: "u_2" })]);
  fireEvent.click(screen.getByRole("button", { name: "Make owner" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toMatch(/You become an administrator, and only they can hand it back/);
  expect(api.transferOwnership).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Make owner" }));
  await waitFor(() => expect(api.transferOwnership).toHaveBeenCalledWith("stf_1"));
});

it("offers it to nobody but the owner, and for nobody who has not joined", () => {
  const { unmount } = show([member({ status: "active", userId: "u_2" })], "administrator");
  expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Make owner" })).toBeNull();
  unmount();
  show([member({})]);
  expect(screen.queryByRole("button", { name: "Make owner" })).toBeNull();
});

it("names the API tokens someone leaving had made, and revokes them only when asked", async () => {
  api.deleteStaff.mockResolvedValue({});
  const token = (id: string, label: string, createdByUserId: string): ScopedToken => ({
    id, label, createdByUserId, role: "developer", prefix: `mk_live_${id}`, storeIds: "all", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null, expiresAt: null, expired: false,
  });
  const joined = member({ status: "active", userId: "u_2" });
  show([joined], "owner", [token("a", "Stock sync", "u_2"), token("b", "Somebody else's", "u_3")]);

  const remove = () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    return within(screen.getByRole("dialog"));
  };
  let dialog = remove();
  expect(dialog.getByText("Stock sync")).toBeTruthy();
  expect(dialog.queryByText("Somebody else's")).toBeNull();
  fireEvent.click(dialog.getByRole("checkbox"));
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

  // A tick does not carry over to the next time the dialog opens.
  dialog = remove();
  fireEvent.click(dialog.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(api.deleteStaff).toHaveBeenCalledWith("stf_1", { revokeTokens: false }));

  dialog = remove();
  fireEvent.click(dialog.getByRole("checkbox"));
  fireEvent.click(dialog.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(api.deleteStaff).toHaveBeenLastCalledWith("stf_1", { revokeTokens: true }));
});
