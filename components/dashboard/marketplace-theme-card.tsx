import Link from "next/link";
import { formatMinor } from "@markii/renderer/money";
import type { MarketplaceTheme } from "@/lib/api/marketplace";
import { Badge } from "@/components/ui/badge";

/** `priceMinor` is the lowest tier's; with more than one tier it reads "From …". */
export function marketplacePriceLabel(priceMinor: number, currency: string, tiers = 1): string {
  if (priceMinor === 0) return "Free";
  return tiers > 1 ? `From ${formatMinor(priceMinor, currency)}` : formatMinor(priceMinor, currency);
}

export function MarketplaceThemeCard({ theme }: { theme: MarketplaceTheme }) {
  const image = theme.previewImages[0];
  return (
    <article className="flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-sm)] transition-colors hover:bg-hover-soft">
      <Link href={`/dashboard/marketplace/${theme.slug}`} className="flex min-w-0 flex-1 flex-col">
        {image ? (
          // Preview URLs are opaque storage links; the first is the card image.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="h-40 w-full object-cover bg-hover" />
        ) : (
          <div className="flex h-40 items-center justify-center bg-hover text-sm text-muted">No preview</div>
        )}
        <div className="flex flex-1 flex-col p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="truncate text-base font-semibold text-foreground">{theme.name}</h2>
            <p className="shrink-0 text-sm font-medium text-foreground">{marketplacePriceLabel(theme.priceMinor, theme.currency, theme.licenceOptions.length)}</p>
          </div>
          <p className="mt-1 text-sm text-muted">{theme.designer.name}</p>
          {theme.summary ? <p className="mt-2 line-clamp-2 text-sm text-muted">{theme.summary}</p> : null}
          <div className="mt-4 flex flex-wrap gap-1.5">
            {theme.free ? <Badge variant="info">Free</Badge> : null}
            {theme.yours ? <Badge variant="neutral">Yours</Badge> : null}
            {theme.owned && !theme.yours && !theme.free ? <Badge variant="success">Owned</Badge> : null}
          </div>
        </div>
      </Link>
      {theme.demoUrl ? (
        <a
          href={theme.demoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="border-t border-border px-5 py-2.5 text-sm text-muted hover:text-foreground"
        >
          See it live
        </a>
      ) : null}
    </article>
  );
}
