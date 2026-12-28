import { loadOrError } from "@/lib/api/load";
import { canEditCatalog, EDITING_BLOCKED_COPY } from "@/lib/api/org";
import { getMe, listChannels } from "@/lib/api/server";
import { ChannelsPanel } from "@/components/dashboard/channels-panel";
import { FetchError } from "@/components/dashboard/fetch-error";
import { PageHeader } from "@/components/ui/page-header";

export default async function ChannelsPage() {
  const [channels, me] = await Promise.all([loadOrError(() => listChannels()), loadOrError(() => getMe())]);
  const canWrite = canEditCatalog(me.data);
  return (
    <div>
      <PageHeader
        title="Channels"
        description="Every way your products reach shoppers and AI assistants, and whether each one works right now."
      />
      {channels.error ? <FetchError title="Channels unavailable" message={channels.error} /> : null}
      {channels.data && !canWrite ? <p className="mb-6 text-sm text-muted">{EDITING_BLOCKED_COPY}</p> : null}
      {channels.data ? <ChannelsPanel channels={channels.data.items} canWrite={canWrite} /> : null}
    </div>
  );
}
