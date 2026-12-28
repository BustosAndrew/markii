import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ScopedToken } from "@/lib/api/org";
import { TokensPanel } from "./tokens-panel";

const { createToken } = vi.hoisted(() => ({ createToken: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/org", async (original) => ({ ...(await original<typeof import("@/lib/api/org")>()), createToken }));

const token = (extra: Partial<ScopedToken>): ScopedToken => ({
  id: "tok_1", label: "CI", role: "viewer", prefix: "mk_live_abc", storeIds: "all", createdByUserId: null,
  createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null, expiresAt: null, expired: false, ...extra,
});
const show = (tokens: ScopedToken[] = []) => render(<TokensPanel tokens={tokens} sites={[]} callerRole="owner" callerStoreIds="all" />);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("sends no expiry unless one is chosen, and the end of the last day when it is", async () => {
  createToken.mockResolvedValue({ ...token({}), token: "mk_live_x", tokenNote: "" });
  show();
  const create = async () => {
    fireEvent.change(screen.getByLabelText("New token"), { target: { value: "CI" } });
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() => expect((screen.getByLabelText("New token") as HTMLInputElement).value).toBe(""));
    return createToken.mock.lastCall![0].expiresAt;
  };
  expect(await create()).toBeNull();

  fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "30" } });
  expect(Math.round((new Date(await create()).getTime() - Date.now()) / 86_400_000)).toBe(30);

  fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "date" } });
  fireEvent.change(screen.getByLabelText("New token"), { target: { value: "CI" } });
  expect((screen.getByRole("button", { name: "Create token" }) as HTMLButtonElement).disabled, "no day picked").toBe(true);
  fireEvent.change(screen.getByLabelText("Last day it works"), { target: { value: "2027-03-05" } });
  expect(await create()).toBe(new Date("2027-03-05T23:59:59").toISOString());
});

it("marks one that has expired, and does not call removing it revoking", () => {
  show([token({ expiresAt: "2026-12-20T00:00:00Z", expired: true }), token({ id: "tok_2", label: "Bot", expiresAt: "2030-01-01T00:00:00Z" })]);
  expect(screen.getByText(/^expired/)).toBeTruthy();
  expect(screen.getByText(/^expires/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.getByText(/It has expired and no longer works/)).toBeTruthy();
});
