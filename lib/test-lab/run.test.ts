import type { LanguageModel } from "ai";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { expect, it, vi } from "vitest";

/** A Test Lab run to its last step (D162). The rest of a run is held by `tests/integration/test-lab.test.ts`. */

vi.mock("../ops-agents/usage", () => ({ recordUsage: async () => {} }));
vi.mock("../payments", () => ({ usableRails: async () => ({ stripe: true }) }));
vi.mock("../storefront-docs", () => ({ renderLlmsFullTxt: async () => "Delivery takes two days." }));

const { runTest } = await import("./run");

it("keeps the same tools to the end, and is told when to answer", async () => {
  const steps: { tools: string[]; told: boolean }[] = [];
  const model = new MockLanguageModelV4({
    doStream: async ({ tools, prompt }) => {
      const told = JSON.stringify(prompt.at(-1)).includes("Call submit_result now");
      steps.push({ tools: (tools ?? []).map((t) => t.name), told });
      // A model that would go on reading for as long as it was let.
      const call = told
        ? { toolName: "submit_result", input: { answer: "Nothing fits.", picks: [], rejected: [], missing: [] } }
        : { toolName: "read_store_pages", input: {} };
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "tool-call" as const, toolCallId: `c${steps.length}`, toolName: call.toolName, input: JSON.stringify(call.input) },
            {
              type: "finish" as const,
              finishReason: { unified: "tool-calls" as const, raw: undefined },
              usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
            },
          ],
        }),
      };
    },
  }) as LanguageModel;
  const site = { id: 1, name: "Shop", status: "live", purchasesEnabled: true, agentDiscovery: true };
  const result = await runTest({ orgId: "org_1", data: { site, rootUrl: "https://shop.test" } as never, query: "A gift", shopper: "gift", model, modelKey: "sonnet" });

  expect(result.answer).toBe("Nothing fits.");
  expect(steps).toHaveLength(10);
  expect(steps.map((s) => s.told)).toEqual([...Array(9).fill(false), true]);
  for (const s of steps) expect(s.tools).toEqual(steps[0].tools);
});
