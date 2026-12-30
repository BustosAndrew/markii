import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDirectory, AgentProposal } from "@/lib/api/agents";
import { ApiClientError } from "@/lib/api/types";

/**
 * The cards an agent's proposals become (D172). Approving one writes to the
 * store, so a wrong price or a field left out here is a change nobody agreed to.
 */

const api = vi.hoisted(() => ({ approveAgentProposal: vi.fn(), getAgentSession: vi.fn(), rejectAgentProposal: vi.fn() }));
vi.mock("@/lib/api/agents", async (original) => ({ ...(await original<typeof import("@/lib/api/agents")>()), ...api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const { AgentChat } = await import("./agent-chat");
const { AgentProposalCard } = await import("./agent-proposal-card");

const proposal = (over: Partial<AgentProposal>): AgentProposal => ({
  id: "ap_1",
  sessionId: "as_1",
  agent: "brand",
  actionId: "catalog.createProduct",
  input: {},
  riskTier: "low",
  summary: "Add a product",
  rationale: null,
  diff: [],
  affectedCount: 1,
  status: "pending",
  invocationId: null,
  undoneByInvocationId: null,
  undoable: false,
  created: [],
  currency: "USD",
  products: [],
  error: null,
  decidedAt: null,
  createdAt: "2026-12-30T00:00:00.000Z",
  ...over,
});
const card = (over: Partial<AgentProposal>) => render(<AgentProposalCard proposal={proposal(over)} onChange={() => {}} />);
/** What a labelled line on the card says. */
const said = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  vi.stubGlobal("localStorage", undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a card for something new", () => {
  it("shows a product as it would be sold, and no number it will never have", () => {
    card({
      input: { name: "Cedar candle", priceCents: 2400, description: "Hand poured.", images: ["https://files.test/a.jpg"], stock: 12, requiresShipping: true, categoryId: 4 },
      diff: [{ entity: "product", entityId: "9041", path: "created", before: null, after: { name: "Cedar candle" }, isNew: true }],
    });
    expect(screen.getByText("Cedar candle")).toBeTruthy();
    expect(screen.getByText("Hand poured.")).toBeTruthy();
    expect(screen.getByAltText("Picture 1").getAttribute("src")).toBe("https://files.test/a.jpg");
    expect(said("Price")).toBe("$24.00");
    expect(said("Stock")).toBe("12");
    expect(said("Delivered")).toBe("Yes");
    expect(said("On sale")).toBe("Yes, once approved");
    // Nobody wrote words for this field, and it is still not approved unseen.
    expect(said("Category number")).toBe("4");
    expect(document.body.textContent).not.toContain("9041");
  });

  it("uses the currency's own decimals", () => {
    card({ input: { name: "Mug", priceCents: 1500 }, currency: "JPY" });
    expect(said("Price")).toBe("¥1,500");
  });

  it("lists each combination's own price and stock", () => {
    card({
      input: {
        name: "Tee",
        priceCents: 2000,
        options: [{ name: "Size", values: ["S", "M"] }],
        initialValues: [
          { optionValues: { Size: "S" }, stock: 3 },
          { optionValues: { Size: "M" }, priceMinor: 2200 },
        ],
      },
    });
    expect(said("Size")).toBe("S, M");
    expect(screen.getByText("S, 3 in stock")).toBeTruthy();
    expect(screen.getByText("M, $22.00, 0 in stock")).toBeTruthy();
    expect(screen.queryByText("Stock", { selector: "dt" })).toBeNull();
  });

  it("says where a delivery zone goes and what each rate costs", () => {
    card({
      actionId: "shipping.createZone",
      input: {
        name: "Home",
        countries: ["US", "CA"],
        rates: [
          { name: "Standard", type: "flat", priceMinor: 599 },
          { name: "Free", type: "free_over_threshold", priceMinor: 0, minSubtotalMinor: 7500 },
        ],
      },
    });
    expect(said("Delivers to")).toBe("United States, Canada");
    expect(screen.getByText("Standard: $5.99")).toBeTruthy();
    expect(screen.getByText("Free: free, orders from $75.00")).toBeTruthy();
  });

  it("warns that a zone without rates refuses orders", () => {
    card({ actionId: "shipping.createZone", input: { name: "Rest", countries: [] } });
    expect(said("Delivers to")).toBe("Everywhere no other zone covers");
    expect(screen.getByText(/orders to these places are refused/)).toBeTruthy();
  });

  it("names a collection's products rather than numbering them", () => {
    card({ actionId: "catalog.setCollectionProducts", input: { collectionId: 3, productIds: [8, 9] }, products: [{ id: 8, name: "Cedar" }] });
    expect(screen.getByText("Cedar")).toBeTruthy();
    expect(screen.getByText(/Product 9, which is no longer there/)).toBeTruthy();
  });

  it("offers Undo only for what can be undone, and a way to what was made", () => {
    card({ status: "executed", invocationId: "inv_1", created: [{ entity: "product", id: "12" }] });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open the product" }).getAttribute("href")).toBe("/dashboard/products/12");
    cleanup();
    card({ actionId: "catalog.updateProduct", status: "executed", invocationId: "inv_1", undoable: true });
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("shows a changed price as money", () => {
    card({ actionId: "catalog.updateProduct", diff: [{ entity: "product", entityId: "7", path: "priceCents", before: 2000, after: 2450 }] });
    expect(screen.getByText("Price").parentElement?.textContent).toBe("Price $20.00 → $24.50");
  });
});

/** D174: the merchant's final say, so the buttons say what they do. */
describe("publishing and opening the store", () => {
  it("names what each press does, and reminds them of tax before the store opens", () => {
    card({ actionId: "builder.publish", riskTier: "high" });
    expect(screen.getByRole("button", { name: "Publish now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not yet" })).toBeTruthy();
    cleanup();
    card({ actionId: "sites.publish", riskTier: "medium" });
    expect(screen.getByRole("button", { name: "Open the store" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tax settings" }).getAttribute("href")).toBe("/dashboard/settings/tax");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("links to the open store, or says why its address does not answer yet", async () => {
    const opens = proposal({ actionId: "sites.publish", riskTier: "medium" });
    const approval = (problem: string | null) => ({ proposal: { ...opens, status: "executed" }, opened: { url: "https://cedar.test", problem } });
    api.approveAgentProposal.mockResolvedValueOnce(approval(null));
    render(<AgentProposalCard proposal={opens} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the store" }));
    expect((await screen.findByRole("link", { name: "See your open store" })).getAttribute("href")).toBe("https://cedar.test");
    cleanup();
    api.approveAgentProposal.mockResolvedValueOnce(approval("Try again later."));
    render(<AgentProposalCard proposal={opens} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the store" }));
    expect(await screen.findByText(/address does not answer yet. Try again later./)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "See your open store" })).toBeNull();
  });
});

describe("deciding on several cards", () => {
  const directory = {
    models: [{ id: "sonnet", name: "Sonnet", about: "", usage: "" }],
    defaultModel: "sonnet",
    allowance: { usedTokens: 0, capTokens: 1, remainingTokens: 1, allowed: true, periodStart: "", resetsAt: "" },
  } as Pick<AgentDirectory, "models" | "defaultModel" | "allowance">;
  const three = [
    proposal({ id: "ap_1", summary: "Add Cedar" }),
    proposal({ id: "ap_2", summary: "Add Fig" }),
    proposal({ id: "ap_3", summary: "Publish", actionId: "builder.publish", riskTier: "high" }),
    proposal({ id: "ap_4", summary: "Open it", actionId: "sites.publish", riskTier: "medium" }),
  ];
  const chat = (proposals: AgentProposal[], onApplied = vi.fn()) => {
    render(
      <AgentChat
        agent="brand"
        directory={directory}
        sessionId="as_1"
        initialMessages={[
          { id: "m1", role: "user", parts: [{ type: "text", text: "Add them" }] },
          { id: "m2", role: "assistant", parts: proposals.map((p, i) => ({ type: "tool-propose_x", toolCallId: `t${i}`, state: "output-available", input: {}, output: { status: "proposed", proposalId: p.id } })) },
        ]}
        initialProposals={proposals}
        canSend
        onSessionId={() => {}}
        onFinished={() => {}}
        onApplied={onApplied}
      />,
    );
    return onApplied;
  };
  const done = (id: string) => ({ proposal: { ...three.find((p) => p.id === id)!, status: "executed", invocationId: `inv_${id}` } });

  it("approves all but publishing and opening, in order, and tells the preview", async () => {
    api.approveAgentProposal.mockImplementation(async (id: string) => done(id));
    const onApplied = chat(three);
    fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(api.approveAgentProposal.mock.calls.map(([id]) => id)).toEqual(["ap_1", "ap_2"]);
    expect(screen.getAllByText("Applied")).toHaveLength(2);
    // Both still wait, so the conversation does not offer to go on.
    expect(screen.getByRole("button", { name: "Publish now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open the store" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });

  it("goes on past a card that is refused, and says so on it", async () => {
    api.approveAgentProposal.mockImplementation(async (id: string) => {
      if (id === "ap_1") throw new ApiClientError(409, "CONFLICT", "This store already has a product called Cedar.");
      return done(id);
    });
    api.getAgentSession.mockResolvedValue({ proposals: [{ ...three[0], status: "failed", error: "This store already has a product called Cedar." }, done("ap_2").proposal] });
    chat(three.slice(0, 2));
    fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
    expect(await screen.findByText("Failed")).toBeTruthy();
    expect(screen.getByText("Applied")).toBeTruthy();
    expect(api.approveAgentProposal).toHaveBeenCalledTimes(2);
  });

  it("stops at a refusal that every other card would meet too", async () => {
    api.approveAgentProposal.mockRejectedValue(new ApiClientError(402, "TRIAL_ENDED", "Your free month has ended."));
    api.getAgentSession.mockResolvedValue({ proposals: three });
    chat(three);
    fireEvent.click(screen.getByRole("button", { name: "Approve all 2" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(api.approveAgentProposal).toHaveBeenCalledTimes(1);
  });

  it("offers to go on once every card is decided", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).message.parts[0].text);
      return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    });
    api.getAgentSession.mockResolvedValue({ proposals: [] });
    chat([{ ...three[0], status: "executed" }, { ...three[1], status: "rejected" }]);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(sent).toEqual(["I have decided on the cards. What is next?"]));
  });
});
