import { getMe } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { canEditSites, orgWideBlock } from "@/lib/api/org";
import { AgentStart } from "@/components/dashboard/agent-start";
import { FetchError } from "@/components/dashboard/fetch-error";
import { ErrorState } from "@/components/ui/error-state";

/** Start a store by describing it to the brand agent (D173). The same people may as with the ordinary form. */
export default async function BuildWithAgentPage() {
  const { data: me, error } = await loadOrError(() => getMe());
  if (!me) return <FetchError title="Cannot create a website" message={error ?? "Your permissions could not be loaded."} />;
  const blocked = orgWideBlock(canEditSites(me), me.storeIds);
  if (blocked) return <ErrorState title="Cannot create a website" message={blocked} />;
  return <AgentStart />;
}
