import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StaffMember } from "@/lib/api/org";
import { StaffPanel } from "./staff-panel";

const api = vi.hoisted(() => ({ inviteStaff: vi.fn(), resendInvitation: vi.fn(), deleteStaff: vi.fn(), updateStaff: vi.fn(), transferOwnership: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/org", async (original) => ({ ...(await original<object>()), ...api }));

const member = (over: Partial<StaffMember>): StaffMember => ({
  id: "stf_1", orgId: "org_1", userId: "", name: "", email: "sam@example.com",
  role: "viewer", storeIds: "all", status: "invited", lastActiveAt: null, ...over,
});
const show = (staff: StaffMember[], callerRole: "owner" | "administrator" = "owner") =>
  render(
    <StaffPanel staff={staff} seatLimit={5} currentUserId="u_owner" callerRole={callerRole} callerStoreIds="all" sites={[]} />,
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
