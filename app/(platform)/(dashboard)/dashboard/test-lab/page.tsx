import { loadOrError } from "@/lib/api/load";
import { canEditCatalog } from "@/lib/api/org";
import { getAgentDirectory, getMe, listSites, listTestRuns, listTestScenarios } from "@/lib/api/server";
import { FetchError } from "@/components/dashboard/fetch-error";
import { TestLab } from "@/components/dashboard/test-lab";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export default async function TestLabPage() {
  const [sites, scenarios, runs, agents, me] = await Promise.all([
    loadOrError(() => listSites({ limit: 100 })),
    loadOrError(() => listTestScenarios()),
    loadOrError(() => listTestRuns({ limit: 20 })),
    loadOrError(() => getAgentDirectory()),
    loadOrError(() => getMe()),
  ]);
  const error = sites.error ?? scenarios.error ?? runs.error ?? agents.error;
  return (
    <div>
      <PageHeader
        title="Test Lab"
        description="Ask for something a shopper would want. An AI model shops in your store, seeing only what your store publishes, and says what it would recommend and what it could not find out."
      />
      {error ? <FetchError title="Test Lab unavailable" message={error} /> : null}
      {!error && sites.data?.items.length === 0 ? (
        <EmptyState
          title="No store to test yet"
          description="Create a website and add products, then come back."
          action={<ButtonLink href="/dashboard/websites">Create a website</ButtonLink>}
        />
      ) : null}
      {!error && sites.data?.items.length ? (
        <TestLab
          sites={sites.data.items.map((s) => ({ id: s.id, name: s.name, slug: s.slug }))}
          scenarios={scenarios.data!}
          runs={runs.data!.items}
          agents={agents.data!}
          canSave={canEditCatalog(me.data)}
        />
      ) : null}
    </div>
  );
}
