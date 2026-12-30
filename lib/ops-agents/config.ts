import { limitFromEnv, type RateLimitPolicy } from "../rate-limit";

/**
 * Merchant agents (D47, `docs/AGENT-OPS.md`) — configuration and the beta cap.
 *
 * Pure: nothing here touches the database, so the numbers are testable. The
 * ledger that the cap is measured against is `./usage`.
 */

/**
 * The models a person may pick for any agent (D119): the latest Haiku, Sonnet and Opus.
 *
 * Clients send the key, never the id, so moving to a newer version is an edit here.
 *
 * `allowanceRate` is the model's price against Sonnet's, input and output alike, so the
 * allowance costs Markii the same whichever is picked. `usage` says that to the person
 * choosing, so the two change together.
 */
export const AGENT_MODELS = {
  haiku: {
    id: "claude-haiku-5-5",
    name: "Haiku 5.5",
    about: "Fastest. Good for quick questions and small edits.",
    allowanceRate: 0.05,
    usage: "Uses the least: about 1/20 as much of your allowance as Sonnet.",
  },
  sonnet: {
    id: "claude-sonnet-5-6",
    name: "Sonnet 5.6",
    about: "Balanced. Good for most work.",
    allowanceRate: 1,
    usage: "Uses about 20 times as much of your allowance as Haiku, and half as much as Opus.",
  },
  opus: {
    id: "claude-opus-5-6",
    name: "Opus 5.6",
    about: "Most capable. Good for big or tricky jobs.",
    allowanceRate: 2,
    usage: "Uses the most: about twice as much of your allowance as Sonnet.",
  },
} as const;

export type AgentModelKey = keyof typeof AGENT_MODELS;
export const AGENT_MODEL_KEYS = Object.keys(AGENT_MODELS) as [AgentModelKey, ...AgentModelKey[]];
export const DEFAULT_AGENT_MODEL: AgentModelKey = "sonnet";

/**
 * Whether model calls can authenticate at all: Markii's own Anthropic key.
 *
 * Without it the chat route answers `503 CONFIGURATION_REQUIRED` up front rather than
 * opening a stream that fails on its first token — the same refuse-don't-stub rule as
 * SES and Stripe.
 */
export function isModelConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/**
 * An allowance of Sonnet tokens as each model's own tokens, for one used on its own all month.
 *
 * How much each plan includes is in `lib/plans.ts` (D119): a hard monthly stop, because
 * the beta is free and model inference can outrun every other cost Markii has (D2).
 */
export function tokensByModel(sonnetTokens: number): Record<AgentModelKey, number> {
  return Object.fromEntries(
    AGENT_MODEL_KEYS.map((key) => [key, Math.round(sonnetTokens / AGENT_MODELS[key].allowanceRate)]),
  ) as Record<AgentModelKey, number>;
}

/** "1 million", "500 thousand". */
export const tokenAmount = (tokens: number) =>
  new Intl.NumberFormat("en-US", { notation: "compact", compactDisplay: "long" }).format(tokens);

/** One plan's allowance in words, by model. */
export const usageAmounts = (byModel: Record<AgentModelKey, number>) =>
  new Intl.ListFormat("en-US", { type: "disjunction" }).format(
    AGENT_MODEL_KEYS.map((key) => `${tokenAmount(byModel[key])} tokens with ${AGENT_MODELS[key].name}`),
  );

/**
 * Turns per person per hour. The cap bounds spend over a month; this bounds a
 * runaway client in an afternoon, before it has spent the month.
 */
export const AGENT_TURN_RATE_LIMIT: RateLimitPolicy = {
  limit: limitFromEnv("AGENT_TURNS_PER_HOUR", 60),
  windowMs: 60 * 60_000,
};

/**
 * Model steps per turn — each tool call and its follow-up is a step. Enough
 * to search, read a few products and propose; not enough to wander a catalog.
 */
export const AGENT_MAX_STEPS = 12;

/**
 * Output tokens per step. These models think before they answer and that counts here,
 * so a tight limit ends in a reply with nothing in it. The allowance bounds the spend.
 */
export const AGENT_MAX_OUTPUT_TOKENS = 8_000;

/**
 * The brand agent's per-turn limits, larger than the others' because a
 * redesign *is* the work: a hero, three sections and a palette is a dozen
 * edits, and one `builder.insertNodes` carrying a section's subtree is a few
 * thousand tokens of tool input. Still bounded — a turn that wants more stops
 * and asks (`AGENT_MAX_DRAFT_WRITES_PER_TURN`).
 */
export const BRAND_MAX_STEPS = 30;
export const BRAND_MAX_OUTPUT_TOKENS = 16_000;

/** Draft edits one brand-agent turn may apply before it must stop and report. */
export const AGENT_MAX_DRAFT_WRITES_PER_TURN = 60;

/**
 * Pictures one brand-agent turn may look at: its own pages, the store's photos. Each
 * stays in front of the model for the rest of the turn and is paid for at every step.
 */
export const AGENT_MAX_LOOKS_PER_TURN = 12;

/**
 * Proposals one turn may create. `docs/AGENT-OPS.md` §3 caps bulk work per
 * action; this caps it per turn, so "rewrite all 400 descriptions" becomes a
 * reviewable batch the merchant asks to continue, not 400 cards at once.
 */
export const AGENT_MAX_PROPOSALS_PER_TURN = 20;

/** Start of the UTC month containing `now` — the window the cap is measured over. */
export function usagePeriodStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Start of the next UTC month — when the allowance resets. */
export function usagePeriodEnd(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export type AgentAllowance = {
  /** As Sonnet tokens: what each model used, times its `allowanceRate`. */
  usedTokens: number;
  capTokens: number;
  remainingTokens: number;
  /** False once the month's allowance is spent. A turn in progress finishes. */
  allowed: boolean;
  periodStart: string;
  resetsAt: string;
};

export function allowanceFor(usedTokens: number, capTokens: number, now = new Date()): AgentAllowance {
  return {
    usedTokens,
    capTokens,
    remainingTokens: Math.max(0, capTokens - usedTokens),
    allowed: usedTokens < capTokens,
    periodStart: usagePeriodStart(now).toISOString(),
    resetsAt: usagePeriodEnd(now).toISOString(),
  };
}
