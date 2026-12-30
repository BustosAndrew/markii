import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/types";
import { takeStartMessage } from "@/lib/start-message";

/** From "Build a store with AI" to the first message in the new store's editor (D173). */

const api = vi.hoisted(() => ({
  getAgentDirectory: vi.fn(),
  listAgentSessions: vi.fn(),
  getAgentSession: vi.fn(),
  createSite: vi.fn(),
  push: vi.fn(),
}));
vi.mock("@/lib/api/agents", async (original) => ({
  ...(await original<typeof import("@/lib/api/agents")>()),
  getAgentDirectory: api.getAgentDirectory,
  listAgentSessions: api.listAgentSessions,
  getAgentSession: api.getAgentSession,
}));
vi.mock("@/lib/api/sites", () => ({ createSite: api.createSite }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: api.push, refresh: () => {} }) }));

const { AgentStart } = await import("./agent-start");
const { BrandChat } = await import("@/components/builder/brand-chat");

const directory = (over = {}) => ({
  agents: [],
  configured: true,
  models: [{ id: "sonnet", name: "Sonnet", about: "", usage: "" }],
  defaultModel: "sonnet",
  allowance: { usedTokens: 0, capTokens: 1, remainingTokens: 1, allowed: true, periodStart: "", resetsAt: "" },
  ...over,
});
const go = () => screen.getByRole("button", { name: "Create the store and start" }) as HTMLButtonElement;
const write = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.getAgentDirectory.mockResolvedValue(directory());
  api.createSite.mockResolvedValue({ id: 7, slug: "cedar-co" });
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("starting a store by describing it", () => {
  it("creates a draft store, once, and carries the words to its editor", async () => {
    render(<AgentStart />);
    write("Store name", "Cedar & Co");
    write("Your business", "Soy candles");
    await waitFor(() => expect(go().disabled).toBe(false));
    const button = go();
    fireEvent.click(button);
    fireEvent.submit(button.form!);
    await waitFor(() => expect(api.push).toHaveBeenCalledWith("/dashboard/websites/cedar-co/design"));
    expect(api.createSite).toHaveBeenCalledTimes(1);
    expect(api.createSite.mock.calls[0][0]).toMatchObject({ name: "Cedar & Co", status: "draft", slug: undefined });
    expect(takeStartMessage(7)).toEqual({ text: "Soy candles", files: [] });
    // Read once: a reload must not send it again.
    expect(takeStartMessage(7)).toBeNull();
  });

  it("asks for an address only when the name's is taken", async () => {
    api.createSite.mockRejectedValueOnce(new ApiClientError(409, "CONFLICT", 'site slug "cedar-co" is already taken'));
    render(<AgentStart />);
    write("Store name", "Cedar Co");
    write("Your business", "Soy candles");
    expect(screen.queryByLabelText("Store address")).toBeNull();
    await waitFor(() => expect(go().disabled).toBe(false));
    fireEvent.click(go());
    expect(((await screen.findByLabelText("Store address")) as HTMLInputElement).value).toBe("cedar-co-2");
    fireEvent.click(go());
    await waitFor(() => expect(api.createSite).toHaveBeenCalledTimes(2));
    expect(api.createSite.mock.calls[1][0].slug).toBe("cedar-co-2");
  });

  it("creates nothing when the month's allowance is used", async () => {
    api.getAgentDirectory.mockResolvedValue(directory({ allowance: { ...directory().allowance, allowed: false } }));
    render(<AgentStart />);
    write("Store name", "Cedar Co");
    write("Your business", "Soy candles");
    expect((await screen.findByRole("status")).textContent).toContain("allowance is used");
    expect(go().disabled).toBe(true);
  });
});

describe("the new store's editor", () => {
  const sent: string[] = [];
  const open = () =>
    render(
      <StrictMode>
        <BrandChat
          siteId={7}
          canEdit
          onHold={false}
          context={() => ({ siteId: 7 })}
          onToolResult={() => {}}
          onStop={async () => {}}
          onBusyChange={() => {}}
          stopSignal={0}
          onApplied={() => {}}
        />
      </StrictMode>,
    );
  beforeEach(() => {
    sent.length = 0;
    api.listAgentSessions.mockResolvedValue({ items: [] });
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).message.parts[0].text);
      return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    });
  });

  it("sends what was written as the first message, once", async () => {
    window.sessionStorage.setItem("markii:start:7", JSON.stringify({ text: "Soy candles", files: [] }));
    open();
    await waitFor(() => expect(sent).toEqual(["Soy candles"]));
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(1);
    expect(screen.getByText("Soy candles")).toBeTruthy();
  });

  it("sends nothing by itself otherwise", async () => {
    open();
    await screen.findByLabelText("Message the brand agent");
    expect(sent).toEqual([]);
  });
});
