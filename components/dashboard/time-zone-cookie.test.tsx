import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TimeZoneCookie } from "./time-zone-cookie";

const refresh = vi.fn();
const router = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const zone = process.env.TZ;
let jar = "";
beforeEach(() => {
  process.env.TZ = "America/Los_Angeles";
  jar = "";
  refresh.mockClear();
  vi.spyOn(document, "cookie", "get").mockImplementation(() => jar);
  vi.spyOn(document, "cookie", "set").mockImplementation((cookie) => {
    jar = cookie.split("; ")[0];
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

it("tells the server the zone, and reads a filtered list again only when it changed", () => {
  window.history.replaceState(null, "", "/dashboard/orders?from=2026-10-02");
  render(<TimeZoneCookie />);
  expect(jar).toBe("markii-time-zone=America%2FLos_Angeles");
  expect(refresh).toHaveBeenCalledTimes(1);

  cleanup();
  render(<TimeZoneCookie />);
  expect(refresh).toHaveBeenCalledTimes(1);

  cleanup();
  process.env.TZ = "Asia/Tokyo";
  render(<TimeZoneCookie />);
  expect(jar).toBe("markii-time-zone=Asia%2FTokyo");
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("does not load a page again that has no date filter", () => {
  window.history.replaceState(null, "", "/dashboard/orders?q=tea");
  render(<TimeZoneCookie />);
  expect(jar).toContain("Los_Angeles");
  expect(refresh).not.toHaveBeenCalled();
});
