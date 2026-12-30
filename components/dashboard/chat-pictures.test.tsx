import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDirectory, AgentKind } from "@/lib/api/agents";
import { CHAT_PICTURES_TEXT, MAX_CHAT_PICTURES } from "@/lib/upload-limits";

/** Attaching pictures to a message for the brand agent (D171). Only the network is stubbed. */

const { uploadProductImage } = vi.hoisted(() => ({ uploadProductImage: vi.fn() }));
vi.mock("@/lib/api/uploads", () => ({ uploadProductImage }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const { AgentChat } = await import("./agent-chat");

const directory = {
  models: [{ id: "sonnet", name: "Sonnet", about: "", usage: "" }],
  defaultModel: "sonnet",
  allowance: { usedTokens: 0, capTokens: 1_000_000, remainingTokens: 1_000_000, allowed: true, periodStart: "", resetsAt: "" },
} as Pick<AgentDirectory, "models" | "defaultModel" | "allowance">;

const chat = (agent: AgentKind, initialMessages: unknown[] = []) =>
  render(
    <AgentChat
      agent={agent}
      directory={directory}
      sessionId={null}
      initialMessages={initialMessages}
      initialProposals={[]}
      canSend
      onSessionId={() => {}}
      onFinished={() => {}}
    />,
  );
const photo = (name: string, type = "image/png") => new File(["x"], name, { type });
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText("Add pictures"), { target: { files } });
const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;

let sent: { message: { parts: unknown[] } }[];
beforeEach(() => {
  sent = [];
  uploadProductImage.mockReset().mockImplementation(async (file: File) => ({ url: `https://files.test/${file.name}` }));
  vi.stubGlobal("localStorage", undefined);
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("pictures in the brand agent's chat", () => {
  it("uploads a picture when it is chosen, and sends it without any words", async () => {
    chat("brand");
    expect(screen.getByText(CHAT_PICTURES_TEXT)).toBeTruthy();
    expect(send().disabled).toBe(true);
    choose(photo("shop.png"));
    expect(screen.getByRole("status").textContent).toBe("Uploading…");
    expect(send().disabled).toBe(true);
    expect((await screen.findByAltText("shop.png")).getAttribute("src")).toBe("https://files.test/shop.png");
    fireEvent.click(send());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].message.parts).toEqual([{ type: "file", mediaType: "image/png", url: "https://files.test/shop.png", filename: "shop.png" }]);
    // It is in the conversation now, and no longer waiting to be sent.
    expect(screen.queryByLabelText("Attached pictures")).toBeNull();
    expect(screen.getByAltText("shop.png")).toBeTruthy();
  });

  it("says which picture was refused and why, and keeps the rest", async () => {
    uploadProductImage.mockImplementationOnce(async () => {
      throw new Error("no");
    });
    chat("brand");
    choose(photo("bad.gif", "image/gif"), photo("good.png"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^bad\.gif: /);
    expect(await screen.findByAltText("good.png")).toBeTruthy();
    expect(screen.queryByLabelText("Remove bad.gif")).toBeNull();
  });

  it("takes the most a message may carry, counting ones added together, and gives a place back", async () => {
    chat("brand");
    const box = screen.getByLabelText("Message the brand agent");
    const names = Array.from({ length: MAX_CHAT_PICTURES + 1 }, (_, i) => photo(`${i}.png`));
    fireEvent.paste(box, { clipboardData: { files: names.slice(0, 4) } });
    fireEvent.paste(box, { clipboardData: { files: names.slice(4) } });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(MAX_CHAT_PICTURES));
    expect(uploadProductImage).toHaveBeenCalledTimes(MAX_CHAT_PICTURES);
    expect((await screen.findByRole("alert")).textContent).toContain(`${MAX_CHAT_PICTURES} pictures`);
    expect((screen.getByLabelText("Add pictures") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Remove 0.png"));
    expect((screen.getByLabelText("Add pictures") as HTMLInputElement).disabled).toBe(false);
  });

  it("is not offered by the other agents, whose server refuses it", () => {
    chat("catalog");
    expect(screen.queryByLabelText("Add pictures")).toBeNull();
    expect(screen.queryByText(CHAT_PICTURES_TEXT)).toBeNull();
  });

  it("shows earlier pictures, and what the agent looked at, when a chat is opened again", () => {
    const looked = (toolCallId: string, input: unknown, output: unknown) => ({ type: "tool-view_page", toolCallId, state: "output-available", input, output });
    chat("brand", [
      { id: "m1", role: "user", parts: [{ type: "file", mediaType: "image/png", url: "https://files.test/old.png", filename: "old.png" }] },
      {
        id: "m2",
        role: "assistant",
        parts: [
          looked("t1", { path: "/", device: "phone" }, { status: "shown" }),
          looked("t2", { path: "/pages/about", device: "desktop" }, { status: "shown" }),
          looked("t3", { path: "/", device: "desktop" }, { status: "unavailable" }),
        ],
      },
    ]);
    expect(screen.getByAltText("old.png")).toBeTruthy();
    expect(screen.getByText("Looked at the home page on a phone")).toBeTruthy();
    expect(screen.getByText("Looked at /pages/about on a computer")).toBeTruthy();
    // A picture that was not taken is never described as one that was.
    expect(screen.getByText(/Could not see the page/)).toBeTruthy();
  });
});
