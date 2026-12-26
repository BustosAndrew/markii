"use client";

import { useId } from "react";
import type { AgentAllowance, AgentModel } from "@/lib/api/agents";
import { Select } from "@/components/ui/field";

const MODEL_KEY = "markii-agent-model";

/** The model this browser last picked, so a new chat starts with it. */
function savedModel(): string | null {
  try {
    return window.localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

export function saveModel(id: string) {
  try {
    window.localStorage.setItem(MODEL_KEY, id);
  } catch {
    // Storage can be blocked. The choice still holds for this chat.
  }
}

/** A reopened chat goes on with the model it last used; a new one with the last pick. */
export function startingModel(messages: unknown[], models: AgentModel[], fallback: string): string {
  const used = (messages as { role?: string; metadata?: { model?: string } }[]).findLast(
    (m) => m?.role === "user" && m.metadata?.model,
  )?.metadata?.model;
  return [used, savedModel()].find((id) => models.some((m) => m.id === id)) ?? fallback;
}

export function usedShare({ usedTokens, capTokens }: AgentAllowance): string {
  if (usedTokens <= 0) return "0%";
  const percent = Math.floor((usedTokens / capTokens) * 100);
  return percent < 1 ? "Less than 1%" : `${Math.min(percent, 100)}%`;
}

/**
 * Which Claude model answers, and what that does to the allowance.
 *
 * The allowance is shared by the whole team, so what a model uses is said beside the
 * choice, before a message is sent, not only once the allowance has run out.
 */
export function AgentModelPicker({
  models,
  value,
  onChange,
  disabled,
  allowance,
}: {
  models: AgentModel[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
  allowance: AgentAllowance;
}) {
  const id = useId();
  const picked = models.find((m) => m.id === value);

  return (
    <div className="mb-2">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-xs font-medium text-foreground">
          Model
        </label>
        <Select
          id={id}
          aria-describedby={`${id}-usage`}
          className="w-auto py-1.5 text-xs"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </div>
      <p id={`${id}-usage`} className="mt-1.5 text-xs leading-5 text-muted">
        {picked ? (
          <>
            {picked.about} <span className="text-foreground">{picked.usage}</span>{" "}
          </>
        ) : null}
        {usedShare(allowance)} of your team&apos;s monthly allowance is used.
      </p>
    </div>
  );
}
