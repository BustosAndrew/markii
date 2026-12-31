import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDirectory, AgentKind } from "@/lib/api/agents";
import { CHAT_FILES_TEXT, MAX_CHAT_DOCUMENTS, MAX_CHAT_PICTURES } from "@/lib/upload-limits";

/** Attaching pictures (D171) and documents (D176) to a message for the brand agent. Only the network is stubbed. */

const { uploadProductImage, addAgentDocument } = vi.hoisted(() => ({ uploadProductImage: vi.fn(), addAgentDocument: vi.fn() }));
vi.mock("@/lib/api/uploads", () => ({ uploadProductImage }));
vi.mock("@/lib/api/agents", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api/agents")>()), addAgentDocument }));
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
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText("Add files"), { target: { files } });
const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;

let sent: { message: { parts: unknown[] } }[];
beforeEach(() => {
  sent = [];
  addAgentDocument.mockReset().mockImplementation(async (file: File) => ({
    url: `markii-document:${file.name}`,
    mediaType: "application/pdf",
    name: file.name,
    label: "PDF",
    size: "12 pages",
    hasText: true,
  }));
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
    expect(screen.getByText(CHAT_FILES_TEXT)).toBeTruthy();
    expect(send().disabled).toBe(true);
    choose(photo("shop.png"));
    expect(screen.getByRole("status").textContent).toBe("Uploading…");
    expect(send().disabled).toBe(true);
    expect((await screen.findByAltText("shop.png")).getAttribute("src")).toBe("https://files.test/shop.png");
    fireEvent.click(send());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].message.parts).toEqual([{ type: "file", mediaType: "image/png", url: "https://files.test/shop.png", filename: "shop.png" }]);
    // It is in the conversation now, and no longer waiting to be sent.
    expect(screen.queryByLabelText("Attached files")).toBeNull();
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
    // Documents have places of their own, and one taken off gives its place back.
    choose(...Array.from({ length: MAX_CHAT_DOCUMENTS }, (_, i) => new File(["x"], `${i}.pdf`)));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(MAX_CHAT_PICTURES + MAX_CHAT_DOCUMENTS));
    expect((screen.getByLabelText("Add files") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Remove 0.png"));
    expect((screen.getByLabelText("Add files") as HTMLInputElement).disabled).toBe(false);
    choose(photo("again.png"));
    expect(await screen.findByAltText("again.png")).toBeTruthy();
  });

  it("is not offered by the assistant, whose server refuses it", () => {
    chat("assistant");
    expect(screen.queryByLabelText("Add files")).toBeNull();
    expect(screen.queryByText(CHAT_FILES_TEXT)).toBeNull();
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

  it("sends a document by its name, saying what was found in it, even when the computer gives it no type", async () => {
    chat("catalog");
    choose(new File(["x"], "Price list.docx", { type: "" }));
    expect(screen.getByRole("status").textContent).toContain("Reading…");
    expect(send().disabled).toBe(true);
    expect(await screen.findByText("PDF, 12 pages")).toBeTruthy();
    fireEvent.click(send());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].message.parts).toEqual([{ type: "file", mediaType: "application/pdf", url: "markii-document:Price list.docx", filename: "Price list.docx" }]);
    // Shown by name in the conversation, never as a picture that cannot load.
    expect(screen.getByText("Price list.docx")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("says why a document was refused, and that one has no text to read", async () => {
    addAgentDocument.mockImplementationOnce(async () => {
      throw new Error("This PDF needs a password to open. Save a copy without one and add that.");
    });
    chat("brand");
    choose(new File(["x"], "locked.pdf"));
    expect((await screen.findByRole("alert")).textContent).toBe("locked.pdf: This PDF needs a password to open. Save a copy without one and add that.");
    addAgentDocument.mockImplementationOnce(async (f: File) => ({ url: "markii-document:s", mediaType: "application/pdf", name: f.name, label: "PDF", size: "3 pages", hasText: false }));
    choose(new File(["x"], "scan.pdf"));
    expect(await screen.findByText("No text, so the agent looks at its 3 pages.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not claim to have read a document that did not open", () => {
    const tool = (name: string, toolCallId: string, status: string) => ({ type: `tool-${name}`, toolCallId, state: "output-available", input: {}, output: { status } });
    chat("brand", [{ id: "m1", role: "assistant", parts: [tool("read_document", "t1", "shown"), tool("see_document_pages", "t2", "refused"), tool("use_document_pictures", "t3", "refused")] }]);
    expect(screen.getByText("Read your document")).toBeTruthy();
    expect(screen.getByText("Could not open that part of your document.")).toBeTruthy();
    expect(screen.getByText("Could not copy those pictures.")).toBeTruthy();
  });

  it("says when a reply ran out of steps, and not when it ended in words", () => {
    const read = { type: "tool-read_document", toolCallId: "t1", state: "output-available", input: {}, output: { status: "shown" } };
    const { unmount } = chat("catalog", [{ id: "m1", role: "assistant", parts: [{ type: "text", text: "Reading it." }, read] }]);
    expect(screen.getByText(/It stopped before it was done/)).toBeTruthy();
    unmount();
    chat("catalog", [{ id: "m1", role: "assistant", parts: [read, { type: "text", text: "Here is what it says." }] }]);
    expect(screen.queryByText(/It stopped before it was done/)).toBeNull();
  });
});
