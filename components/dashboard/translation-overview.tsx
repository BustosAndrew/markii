import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { TranslationKind, TranslationOverviewItem } from "@/lib/api/translations";
import { KIND_LABEL } from "./translation-fields";

export type CatalogRow = { kind: TranslationKind; entityId: number; label: string };

export function TranslationOverviewTable({
  slug,
  items,
  catalog,
  languageName,
}: {
  slug: string;
  items: TranslationOverviewItem[];
  catalog: CatalogRow[];
  languageName: (code: string) => string;
}) {
  const translatedKeys = new Set(items.map((i) => `${i.kind}:${i.entityId}`));
  const missing = catalog.filter((row) => !translatedKeys.has(`${row.kind}:${row.entityId}`));

  if (items.length === 0 && missing.length === 0) {
    return (
      <p className="text-sm text-muted">
        Nothing to translate yet. Add products, collections, posts or publish a page, then open Translate from its
        editor.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-sm)]">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="text-muted">
          <tr className="border-b border-border">
            <th className="px-4 py-3 font-medium">Item</th>
            <th className="px-4 py-3 font-medium">Kind</th>
            <th className="px-4 py-3 font-medium">Language</th>
            <th className="px-4 py-3 font-medium">Translated</th>
            <th className="px-4 py-3 font-medium" />
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={`${row.kind}-${row.entityId}-${row.language}`} className="border-b border-border last:border-0">
              <td className="px-4 py-3 font-medium text-foreground">{row.label}</td>
              <td className="px-4 py-3 text-muted">{KIND_LABEL[row.kind] ?? row.kind}</td>
              <td className="px-4 py-3 text-muted">{languageName(row.language)}</td>
              <td className="px-4 py-3">
                <span className="tabular-nums text-muted">
                  {row.translated}/{row.fieldCount}
                </span>
                {row.outdated > 0 ? (
                  <Badge variant="warning" className="ml-2">
                    Outdated
                  </Badge>
                ) : null}
              </td>
              <td className="px-4 py-3 text-right">
                <Link
                  href={`/dashboard/websites/${slug}/languages/${row.kind}/${row.entityId}`}
                  className="text-foreground underline-offset-2 hover:underline"
                >
                  Translate
                </Link>
              </td>
            </tr>
          ))}
          {missing.map((row) => (
            <tr key={`missing-${row.kind}-${row.entityId}`} className="border-b border-border last:border-0">
              <td className="px-4 py-3 font-medium text-foreground">{row.label}</td>
              <td className="px-4 py-3 text-muted">{KIND_LABEL[row.kind] ?? row.kind}</td>
              <td className="px-4 py-3 text-muted">Every language</td>
              <td className="px-4 py-3 text-muted">Not translated</td>
              <td className="px-4 py-3 text-right">
                <Link
                  href={`/dashboard/websites/${slug}/languages/${row.kind}/${row.entityId}`}
                  className="text-foreground underline-offset-2 hover:underline"
                >
                  Translate
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
