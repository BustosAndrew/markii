import "server-only";

import { createAnthropic, type AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import type { LanguageModel } from "ai";
import { ApiError } from "../api";
import type { AuthContext } from "../auth/session";
import { assertAccountStanding } from "../billing/standing-guard";
import { rateLimitHeaders } from "../rate-limit";
import { consumeRateLimit } from "../rate-limit-store";
import { AGENT_MODELS, AGENT_TURN_RATE_LIMIT, isModelConfigured, type AgentModelKey } from "./config";
import { mockModel, mockModelEnabled } from "./mock-model";
import { allowanceForOrg } from "./usage";

/**
 * What stands between a person and a model call Markii pays for: one gate for the
 * agents (D47) and the Test Lab (D162), so a new way to spend the allowance cannot
 * leave out one of the checks.
 */

async function modelFor(key: AgentModelKey): Promise<LanguageModel> {
  if (mockModelEnabled()) return mockModel();
  if (!isModelConfigured()) {
    throw new ApiError("CONFIGURATION_REQUIRED", 503, "Merchant agents are not configured on this deployment.", {
      resolution: "Set ANTHROPIC_API_KEY.",
    });
  }
  return createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY!.trim() })(AGENT_MODELS[key].id);
}

export const MODEL_OPTIONS = {
  anthropic: {
    effort: "medium",
    // Each step resends the instructions, tools and history. Cached, they cost a fraction.
    cacheControl: { type: "ephemeral" },
  } satisfies AnthropicLanguageModelOptions,
};

/** The model to call, or a refusal. `what` names the action where a held account is recorded. */
export async function openModel(
  auth: AuthContext,
  key: AgentModelKey,
  { what, tokenRefusal }: { what: string; tokenRefusal: string },
): Promise<{ model: LanguageModel; userId: string }> {
  if (!auth.user) throw new ApiError("UNAUTHORIZED", 401, tokenRefusal);
  const model = await modelFor(key);

  /**
   * A held account cannot spend Markii's inference either. The proposals
   * would refuse at approval anyway (`invokeAction` gates writes on
   * standing), so letting the chat run would spend tokens producing changes
   * nobody can apply.
   */
  await assertAccountStanding(auth.org.id, what);

  const allowance = await allowanceForOrg(auth.org);
  if (!allowance.allowed) {
    throw new ApiError("QUOTA_EXCEEDED", 409, "This month's agent allowance for the beta is used up.", {
      quota: "agent_tokens",
      ...allowance,
      resolution: `It resets on ${allowance.resetsAt.slice(0, 10)}.`,
    });
  }

  const turnLimit = await consumeRateLimit(`agent:${auth.user.id}`, AGENT_TURN_RATE_LIMIT);
  if (!turnLimit.allowed) {
    throw new ApiError(
      "RATE_LIMITED",
      429,
      `Too many agent messages this hour. Try again in ${Math.ceil(turnLimit.retryAfterSeconds / 60)} minutes.`,
      { retryAfterSeconds: turnLimit.retryAfterSeconds },
      rateLimitHeaders(turnLimit, AGENT_TURN_RATE_LIMIT),
    );
  }
  return { model, userId: auth.user.id };
}
