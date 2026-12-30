import "server-only";

import { tool } from "ai";
import { z } from "zod";
import { ApiError } from "../api";
import type { AuthContext } from "../auth/session";
import { setupStatus, type SetupStep } from "../setup";
import type { HelpTopic } from "./assistant/help";

/** What more than one agent reads to guide a merchant: the setup checklist and the help topics. */

/** A read that failed, returned as a value the model can explain. */
export async function asResult<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    return {
      error: e instanceof ApiError ? e.code : "INTERNAL",
      message: e instanceof ApiError ? e.message : "The read failed.",
    };
  }
}

export type Asker = Pick<AuthContext, "org" | "role" | "storeIds">;

/** A step as the model needs it — the fields a screen uses for layout are dropped. */
function compactStep(s: SetupStep) {
  return {
    id: s.id,
    title: s.title,
    status: s.status,
    required: s.required,
    detail: s.detail,
    href: s.href,
    canAct: s.canAct,
    ...(s.agent ? { agent: s.agent } : {}),
  };
}

/** The checklist, for every store the person can reach or for one. */
export async function readSetup(auth: Asker, siteId?: number) {
  const c = await setupStatus(auth);
  const stores = c.stores.filter((s) => siteId === undefined || s.siteId === siteId);
  return {
    firstRun: c.firstRun,
    // About every store, so it says nothing to an agent that works on one.
    ...(siteId === undefined ? { complete: c.complete, next: c.next ? { siteId: c.next.siteId, step: compactStep(c.next.step) } : null } : {}),
    account: c.account.map(compactStep),
    stores: stores.map((s) => ({
      siteId: s.siteId,
      name: s.name,
      status: s.status,
      requiredRemaining: s.requiredRemaining,
      readyToLaunch: s.readyToLaunch,
      steps: s.steps.map(compactStep),
    })),
  };
}

/** What is left before one store can open, as lines for an agent's instructions. */
export async function setupLines(auth: Asker, siteId: number): Promise<string> {
  const { account, stores } = await readSetup(auth, siteId);
  return [...account, ...stores.flatMap((s) => s.steps)]
    .map((s) =>
      s.status === "todo"
        ? `- To do${s.required ? "" : " (recommended)"}: ${s.title}. ${s.detail} ${s.href}${s.canAct ? "" : " This person's role cannot do it; an owner or administrator can."}`
        : `- ${s.status === "done" ? "Done" : "Not needed"}: ${s.title}. ${s.detail}`,
    )
    .join("\n");
}

export const helpTool = (topics: HelpTopic[]) =>
  tool({
    description: "Open a help topic about how Markii works. The topic list is in your instructions.",
    inputSchema: z.object({ topic: z.enum(topics.map((t) => t.id) as [string, ...string[]]) }),
    execute: async ({ topic }) => {
      const t = topics.find((x) => x.id === topic)!;
      return { title: t.title, body: t.body, links: t.links };
    },
  });

export const topicList = (topics: HelpTopic[]) => topics.map((t) => `- ${t.id}: ${t.summary}`).join("\n");
