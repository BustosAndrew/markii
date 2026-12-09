import { agentDocument } from "../../../lib/agent-docs";

/** `GET /llms-full.txt` — the store's own, from Markii, with its pages pointed at this site (`lib/agent-docs.ts`). */
export async function GET(_req: Request, { params }: { params: Promise<{ lang: string }> }) {
  return agentDocument((await params).lang, "/llms-full.txt", "text/plain; charset=utf-8");
}
