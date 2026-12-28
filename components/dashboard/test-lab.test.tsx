import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentDirectory } from "@/lib/api/agents";
import type { TestRun, TestScenarios } from "@/lib/api/test-lab";
import { TestLab } from "./test-lab";

const { runTest, saveTestScenario, deleteTestScenario } = vi.hoisted(() => ({ runTest: vi.fn(), saveTestScenario: vi.fn(), deleteTestScenario: vi.fn() }));
vi.mock("@/lib/api/test-lab", () => ({ runTest, saveTestScenario, deleteTestScenario }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const agents = (over: Partial<AgentDirectory["allowance"]> = {}): AgentDirectory => ({
  agents: [], configured: true, defaultModel: "sonnet",
  models: [
    { id: "haiku", name: "Haiku 5.5", about: "Fast.", usage: "Uses the least." },
    { id: "sonnet", name: "Sonnet 5.6", about: "Balanced.", usage: "Uses more." },
  ],
  allowance: { usedTokens: 0, capTokens: 100, remainingTokens: 100, allowed: true, periodStart: "2026-12-01", resetsAt: "2027-01-01", ...over },
});
const scenarios: TestScenarios = {
  items: [{ id: 5, siteId: 1, name: "Gift", query: "a tea gift", shopper: "gift", createdAt: "2026-12-20T00:00:00.000Z", lastRun: null }],
  shoppers: [{ id: "everyday", name: "Everyday shopper", about: "A fair price." }, { id: "gift", name: "Gift buyer", about: "For someone else." }],
};
const product = { id: 9, name: "Green tea", url: "https://leaf.example/p/green-tea", priceMinor: 1999, priceMaxMinor: null, currency: "USD", inStock: false };
const run: TestRun = {
  id: 1, siteId: 1, scenarioId: null, query: "green tea", shopper: "everyday", shopperName: "Everyday shopper", modelName: "Haiku 5.5", createdAt: "2026-12-28T00:00:00.000Z",
  result: {
    answer: "Take the green tea.", looked: { searches: [{ query: "tea", found: 3 }], productsRead: 1, readPages: false },
    picked: [{ ...product, reason: "It is green." }], rejected: [], missing: ["Return policy"],
    checkout: { ready: false, blockers: [{ text: "The store is not live yet.", fix: "store" }] }, live: false,
  },
};
const lab = (over: object = {}) => render(<TestLab sites={[{ id: 1, name: "Leaf", slug: "leaf" }]} scenarios={scenarios} runs={[]} agents={agents()} canSave {...over} />);

it("sends the model it shows, which is the one this browser picked last", async () => {
  kept.set("markii-agent-model", "haiku");
  runTest.mockResolvedValue({ run });
  lab();
  expect((screen.getByLabelText("Model") as HTMLSelectElement).value).toBe("haiku");
  fireEvent.change(screen.getByLabelText("What they ask for"), { target: { value: "green tea" } });
  fireEvent.click(screen.getByRole("button", { name: "Run test" }));
  await screen.findByText("Take the green tea.");
  expect(runTest.mock.calls[0][0]).toEqual({ siteId: 1, query: "green tea", shopper: "everyday", model: "haiku" });
  const text = document.body.textContent!;
  for (const said of ["$19.99", "Out of stock", "Return policy", "The store is not live yet.", "“tea” (3 found)"]) expect(text).toContain(said);
  const goes = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
  expect(goes("Edit Green tea")).toBe("/dashboard/products/9?siteId=1");
  expect(goes("to a page of the store")).toBe("/dashboard/websites/leaf/design");
  expect(goes("Open the store's settings")).toBe("/dashboard/websites/leaf");
});

it("ties a run to its saved question only while the words are the saved ones", async () => {
  runTest.mockResolvedValue({ run });
  lab();
  fireEvent.click(screen.getByRole("button", { name: "Run Gift" }));
  await waitFor(() => expect(runTest).toHaveBeenCalledTimes(1));
  expect(runTest.mock.calls[0][0]).toMatchObject({ query: "a tea gift", shopper: "gift", scenarioId: 5 });
  await screen.findByText("Take the green tea.");
  fireEvent.change(screen.getByLabelText("What they ask for"), { target: { value: "a coffee gift" } });
  fireEvent.click(screen.getByRole("button", { name: "Run test" }));
  await waitFor(() => expect(runTest).toHaveBeenCalledTimes(2));
  expect(runTest.mock.calls[1][0]).not.toHaveProperty("scenarioId");
});

it("says why it cannot run once the month's allowance is spent", () => {
  lab({ agents: agents({ allowed: false }) });
  expect(screen.getByText(/allowance is used up/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Run Gift" }) as HTMLButtonElement).disabled).toBe(true);
});
