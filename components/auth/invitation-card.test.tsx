import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InvitationDetail } from "@/lib/api/invitations";
import { InvitationCard, InvitationList } from "./invitation-card";

const api = vi.hoisted(() => ({ acceptInvitation: vi.fn(), createOwnOrganization: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/api/invitations", () => api);
vi.mock("@/lib/api/auth", () => ({ signOut: api.signOut }));

const assign = vi.fn();
const invitation = (over: Partial<InvitationDetail> = {}): InvitationDetail => ({
  id: "stf_1",
  orgName: "Tea House",
  role: "catalog_manager",
  email: "sam@example.com",
  signedInAs: "sam@example.com",
  emailMatches: true,
  ...over,
});

beforeEach(() => {
  vi.spyOn(window.location, "assign").mockImplementation(assign);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.values(api).forEach((fn) => fn.mockReset());
  assign.mockReset();
});

it("joins, then opens the dashboard", async () => {
  api.acceptInvitation.mockResolvedValue({});
  render(<InvitationCard invitation={invitation()} />);
  fireEvent.click(screen.getByRole("button", { name: "Join Tea House" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/dashboard"));
  expect(api.acceptInvitation).toHaveBeenCalledWith("stf_1");
});

it("says why joining failed, and stays put", async () => {
  api.acceptInvitation.mockRejectedValue(new Error("Invitation not found"));
  render(<InvitationCard invitation={invitation()} />);
  fireEvent.click(screen.getByRole("button", { name: "Join Tea House" }));
  expect(await screen.findByText("Invitation not found")).toBeTruthy();
  expect(assign).not.toHaveBeenCalled();
});

it("carries the invitation into sign-up and sign-in when nobody is signed in", () => {
  render(<InvitationCard invitation={invitation({ signedInAs: null, emailMatches: false })} />);
  expect(screen.getByRole("link", { name: "Create an account" }).getAttribute("href")).toBe("/sign-up?invite=stf_1");
  expect(screen.getByRole("link", { name: "I already have an account" }).getAttribute("href")).toBe("/sign-in?invite=stf_1");
});

it("offers no way to join from the wrong account", () => {
  render(<InvitationCard invitation={invitation({ signedInAs: "other@example.com", emailMatches: false })} />);
  expect(screen.queryByRole("button", { name: /^Join/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
});

it("offers an own organization only to someone who has none", () => {
  const mine = { email: "sam@example.com", hasOrganization: false, items: [invitation()] };
  const { rerender } = render(<InvitationList mine={mine} />);
  expect(screen.getByRole("button", { name: "Create my own organization" })).toBeTruthy();
  rerender(<InvitationList mine={{ ...mine, hasOrganization: true }} />);
  expect(screen.queryByRole("button", { name: "Create my own organization" })).toBeNull();
});
