import { formatMinor } from "@markii/renderer/money";
import { loadOrError } from "@/lib/api/load";
import { getReviewListing } from "@/lib/api/server";
import { ReviewListingActions } from "@/components/admin/review-listing-actions";
import { FetchError } from "@/components/dashboard/fetch-error";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";

export default async function AdminListingPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const result = await loadOrError(() => getReviewListing(id));

  if (result.error || !result.data) {
    return (
      <div>
        <PageHeader title="Listing" />
        <FetchError title="Listing not found" message={result.error ?? "Not found"} />
      </div>
    );
  }

  const listing = result.data;

  return (
    <div>
      <PageHeader title={listing.name} description={`/${listing.slug}`} />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">{listing.status}</Badge>
            <span className="text-sm text-muted">
              {listing.licenceOptions
                .map((o) => (o.priceMinor === 0 ? "Free" : `${o.stores === null ? "All stores" : `${o.stores} store${o.stores === 1 ? "" : "s"}`}: ${formatMinor(o.priceMinor, listing.currency)}`))
                .join(" · ")}
            </span>
          </div>
          {listing.summary ? <p className="text-sm leading-6 text-foreground">{listing.summary}</p> : null}
          {listing.description ? <div className="whitespace-pre-wrap text-sm leading-6 text-muted">{listing.description}</div> : null}
          {listing.previewImages.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {listing.previewImages.map((url) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={url} src={url} alt="" className="w-full rounded-[var(--radius-card)] border border-border object-cover" />
              ))}
            </div>
          ) : null}
          {listing.reviewNote ? (
            <p className="rounded-[var(--radius-control)] border border-border bg-hover-soft p-3 text-sm text-muted">
              Last note: {listing.reviewNote}
            </p>
          ) : null}
        </div>
        <aside className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
          {listing.demoUrl ? (
            <a href={listing.demoUrl} target="_blank" rel="noopener noreferrer" className="block text-sm text-foreground underline-offset-2 hover:underline">
              Designer&apos;s live store
            </a>
          ) : (
            <p className="text-sm text-muted">No live demo store.</p>
          )}
          {listing.latest?.packageUrl ? (
            <ButtonLink href={listing.latest.packageUrl} target="_blank" rel="noopener noreferrer" variant="secondary">
              Download package
            </ButtonLink>
          ) : (
            <p className="text-sm text-muted">No submitted package yet.</p>
          )}
          {listing.latest ? (
            <p className="text-xs text-muted">
              v{listing.latest.version} · {listing.latest.documents} documents · {listing.latest.images} images
            </p>
          ) : null}
          <ReviewListingActions listing={listing} />
        </aside>
      </div>
    </div>
  );
}
