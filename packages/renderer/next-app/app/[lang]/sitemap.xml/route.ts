import { agentDocument } from "../../../lib/agent-docs";

/** `GET /sitemap.xml` — the store's own, from Markii, with its pages pointed at this site (`lib/agent-docs.ts`). */
export async function GET(_req: Request, { params }: { params: Promise<{ lang: string }> }) {
  return agentDocument((await params).lang, "/sitemap.xml", "application/xml; charset=utf-8");
}
