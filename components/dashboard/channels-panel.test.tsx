import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Channel, ChannelStore } from "@/lib/api/channels";
import { ChannelsPanel } from "./channels-panel";

const { setChannelFeed, refresh } = vi.hoisted(() => ({ setChannelFeed: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/channels", () => ({ setChannelFeed }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const store = (over: Partial<ChannelStore> = {}): ChannelStore => ({
  siteId: 7, name: "Leaf", slug: "leaf", status: "not_connected", message: null, url: null, lastReadAt: null, lastReadBy: null,
  products: { listed: 12, leftOut: [{ reason: "No price", count: 2 }] }, ...over,
});
const channel = (stores: ChannelStore[], over: Partial<Channel> = {}): Channel => ({
  id: "meta", name: "Facebook and Instagram", kind: "feed", about: "Fills your Meta catalog.", status: stores[0]?.status ?? "not_connected",
  message: null, href: null, steps: ["Turn it on."], docsUrl: null, feed: "meta", stores, ...over,
});

it("says how many products would be listed and why the rest are not, before it is turned on", async () => {
  setChannelFeed.mockResolvedValue({ ok: true, undoable: true, invocationId: "inv_1", result: {} });
  render(<ChannelsPanel channels={[channel([store()])]} canWrite />);
  expect(screen.getByText(/12 products can be listed\. Left out: 2 \(no price\)\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Turn on Facebook and Instagram for Leaf" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(setChannelFeed).toHaveBeenCalledWith({ siteId: 7, channel: "meta", enabled: true });
  expect(screen.getByText("Facebook and Instagram is on for Leaf.")).toBeTruthy();
});

it("shows a file nobody has downloaded as waiting, never as working", () => {
  const url = "https://leaf.example/feeds/meta.xml";
  render(<ChannelsPanel channels={[channel([store({ status: "waiting", url })])]} canWrite />);
  expect(screen.getAllByText("Waiting for its first download").length).toBe(2);
  expect(screen.queryByText("Working")).toBeNull();
  expect(screen.getByRole("link", { name: url })).toBeTruthy();
});

it("offers no switch to someone who cannot change it, nor for what Markii does not do", () => {
  const none = channel([], { id: "assistant_checkout", name: "Checkout inside an AI assistant", kind: "tool", status: "not_available", feed: null, stores: null, steps: [] });
  render(<ChannelsPanel channels={[channel([store()]), none]} canWrite={false} />);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.getByText("Not available")).toBeTruthy();
});
