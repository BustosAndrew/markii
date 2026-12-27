import { agentDocument } from "../../../lib/agent-docs";

/**
 * `GET /sitemap.xml` — the store's own, from Markii, with its pages pointed at this site (`lib/agent-docs.ts`).
 * One too big for a single file lists its parts, and each is this address with `?part=`.
 */
export async function GET(req: Request, { params }: { params: Promise<{ lang: string }> }) {
  const part = new URL(req.url).searchParams.get("part");
  const path = part === null ? "/sitemap.xml" : `/sitemap.xml?part=${encodeURIComponent(part)}`;
  return agentDocument((await params).lang, path, "application/xml; charset=utf-8");
}
