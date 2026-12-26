import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentAllowance } from "@/lib/api/agents";
import { AGENT_MODELS } from "@/lib/ops-agents/config";
import { AgentModelPicker, saveModel, startingModel, usedShare } from "./agent-model-picker";

/** Choosing the model that answers (D119): what it does to the allowance is said beside the choice. */

const models = Object.entries(AGENT_MODELS).map(([id, { name, about, usage }]) => ({ id, name, about, usage }));
const allowance = (usedTokens: number) => ({ usedTokens, capTokens: 1_000_000, allowed: true }) as AgentAllowance;

beforeEach(() => {
  // Node's own `localStorage` global hides happy-dom's and has no methods without a flag.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Picker() {
  const [model, setModel] = useState("sonnet");
  return <AgentModelPicker models={models} value={model} onChange={setModel} disabled={false} allowance={allowance(420_000)} />;
}

it("says how fast the picked model uses the allowance, for each one", () => {
  render(<Picker />);
  const select = screen.getByLabelText("Model") as HTMLSelectElement;
  expect([...select.options].map((o) => o.text)).toEqual(["Haiku 5.5", "Sonnet 5.6", "Opus 5.6"]);
  const note = document.getElementById(select.getAttribute("aria-describedby")!)!;
  expect(note.textContent).toContain("42% of your team's monthly allowance is used");
  for (const { id, usage } of models) {
    fireEvent.change(select, { target: { value: id } });
    expect(note.textContent).toContain(usage);
  }
});

it("goes on with a chat's own model, then the last one picked, then the default", () => {
  const chat = [
    { role: "user", metadata: { model: "haiku" } },
    { role: "user", metadata: { model: "opus" } },
    { role: "assistant" },
  ];
  expect(startingModel([], models, "sonnet")).toBe("sonnet");
  saveModel("haiku");
  expect(startingModel([], models, "sonnet")).toBe("haiku");
  expect(startingModel(chat, models, "sonnet")).toBe("opus");
  // A model that is no longer offered is never sent.
  expect(startingModel([{ role: "user", metadata: { model: "gone" } }], models, "sonnet")).toBe("haiku");
});

it("works when the browser blocks storage", () => {
  vi.stubGlobal("localStorage", undefined);
  saveModel("opus");
  expect(startingModel([], models, "sonnet")).toBe("sonnet");
});

it("shows use as a share that never rounds up to all of it", () => {
  expect([0, 10, 999_999, 1_000_000, 1_300_000].map((n) => usedShare(allowance(n)))).toEqual([
    "0%", "Less than 1%", "99%", "100%", "100%",
  ]);
});
