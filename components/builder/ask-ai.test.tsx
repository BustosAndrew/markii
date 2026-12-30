import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDirectory } from "@/lib/api/agents";
import { AskAiContext, Askable } from "./ask-ai";

/** Asking the agent about one element, or one property of it (D175). */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
const { AgentChat } = await import("@/components/dashboard/agent-chat");

beforeEach(() => vi.stubGlobal("localStorage", undefined));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Ask AI on a property", () => {
  const show = (ask: ((property: string, text: string) => void) | null) =>
    render(
      <AskAiContext value={ask}>
        <Askable property="Text size">
          <input aria-label="Text size" />
        </Askable>
      </AskAiContext>,
    );

  it("sends what was typed, with the property, on Enter", () => {
    const ask = vi.fn();
    show(ask);
    fireEvent.click(screen.getByRole("button", { name: "Ask AI to change Text size" }));
    const box = screen.getByLabelText("What should change about Text size?");
    fireEvent.change(box, { target: { value: "a bit bigger on phones" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(ask).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(ask).toHaveBeenCalledWith("Text size", "a bit bigger on phones");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape and on a press elsewhere, sending nothing", () => {
    const ask = vi.fn();
    show(ask);
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Ask AI to change Text size" }));
    open();
    fireEvent.keyDown(screen.getByLabelText("What should change about Text size?"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it("is not there when the agent cannot be asked", () => {
    show(null);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByLabelText("Text size")).toBeTruthy();
  });
});

describe("a chat about an element", () => {
  const directory = {
    models: [{ id: "sonnet", name: "Sonnet", about: "", inputPerMillionCents: 1, outputPerMillionCents: 1 }],
    defaultModel: "sonnet",
    allowance: { allowed: true, usedTokens: 0, limitTokens: 100, periodStart: "2026-12-01", resetsAt: "2027-01-01" },
  } as unknown as AgentDirectory;
  const chat = (over: Record<string, unknown>) => (
    <AgentChat
      agent="brand"
      directory={directory}
      sessionId={null}
      initialMessages={[]}
      initialProposals={[]}
      canSend
      onSessionId={() => {}}
      onFinished={() => {}}
      context={() => ({ siteId: 1, selectedNodeId: "n_aaaaaaaaaa" })}
      {...over}
    />
  );
  const bodies = () => vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init!.body)));
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "X", message: "no" } }), { status: 500 }))));

  it("shows what the next message is about, and lets go of it", () => {
    const onClearAbout = vi.fn();
    render(chat({ about: "Heading · Hello", onClearAbout }));
    expect(screen.getByText("Heading · Hello")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask about the whole page instead" }));
    expect(onClearAbout).toHaveBeenCalled();
  });

  it("sends it with the message, and says so over the message", async () => {
    render(chat({ about: "Heading · Hello" }));
    const box = screen.getByLabelText("Message the brand agent");
    fireEvent.change(box, { target: { value: "Make it warmer" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bodies()).toHaveLength(1));
    expect(bodies()[0].context).toEqual({ siteId: 1, selectedNodeId: "n_aaaaaaaaaa", about: "Heading · Hello" });
    expect(screen.getAllByText("Heading · Hello")).toHaveLength(2);
  });

  it("sends something asked from a property once, however often it renders", async () => {
    const request = { text: "bigger", property: "Text size" };
    const onRequestTaken = vi.fn();
    const { rerender } = render(chat({ about: "Heading · Hello", request, onRequestTaken }));
    rerender(chat({ about: "Heading · Hello", request, onRequestTaken }));
    await waitFor(() => expect(bodies()).toHaveLength(1));
    expect(bodies()[0]).toMatchObject({ context: { property: "Text size" }, message: { parts: [{ type: "text", text: "bigger" }] } });
    expect(onRequestTaken).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Heading · Hello → Text size")).toBeTruthy();
  });

  it("keeps it in the box when it cannot be sent", () => {
    render(chat({ canSend: false, request: { text: "bigger", property: "Text size" } }));
    expect((screen.getByLabelText("Message the brand agent") as HTMLTextAreaElement).value).toBe("Text size: bigger");
    expect(fetch).not.toHaveBeenCalled();
  });
});
