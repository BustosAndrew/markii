import { ButtonLink } from "@/components/ui/button";
import { MAX_EXPORT_ROWS } from "@/lib/csv";

/**
 * Downloads the list on screen as a file.
 *
 * An export over the limit is refused by the route, and a refused download shows
 * the merchant nothing but a failed file, so it is said here instead. `download`
 * and no prefetch, because the link is a file: the router must not fetch it, and
 * must not build the whole export just because the link is visible.
 */
export function ExportCsv({ href, total }: { href: string; total: number }) {
  if (total > MAX_EXPORT_ROWS) {
    return (
      <p className="max-w-xs text-sm text-muted">
        An export holds {MAX_EXPORT_ROWS.toLocaleString("en-US")} orders at most. Choose a shorter date range to
        export this list.
      </p>
    );
  }
  return (
    <ButtonLink href={href} download prefetch={false} variant="secondary">
      Export CSV
    </ButtonLink>
  );
}
