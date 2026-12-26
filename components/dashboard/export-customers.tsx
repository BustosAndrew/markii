"use client";

import { useState } from "react";
import { exportCustomers, type CustomerExportFilters } from "@/lib/api/commerce";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";
import { MAX_EXPORT_ROWS } from "@/lib/csv";

/**
 * Downloads the customers on screen as a file (D82). Not a link like the orders
 * export: it asks for a second factor first, which a link cannot.
 */
export function ExportCustomers({ filters, total }: { filters: CustomerExportFilters; total: number }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (total > MAX_EXPORT_ROWS) {
    return (
      <p className="max-w-xs text-sm text-muted">
        An export holds {MAX_EXPORT_ROWS.toLocaleString("en-US")} customers at most. Choose a shorter date range or one
        store to export this list.
      </p>
    );
  }

  async function run() {
    // Closed first: the second-factor prompt opens over the page.
    setOpen(false);
    setBusy(true);
    setError(null);
    try {
      const { result } = await exportCustomers(filters);
      if (!result) throw new Error("The export could not be made.");
      save(result.fileName, result.csv);
    } catch (err) {
      setError(publicErrorMessage(err, "The export could not be made."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button variant="secondary" disabled={busy} onClick={() => setOpen(true)}>
        {busy ? "Exporting…" : "Export CSV"}
      </Button>
      <FieldError>{error}</FieldError>
      <ConfirmDialog
        open={open}
        title={`Export ${total.toLocaleString("en-US")} ${total === 1 ? "customer" : "customers"}?`}
        description="The file holds names, emails and phone numbers, so keep it somewhere safe. Only email people marketing if accepts_marketing says true. Guest buyers are not on this list; their emails are in the orders export."
        confirmLabel="Export"
        busy={busy}
        onClose={() => setOpen(false)}
        onConfirm={run}
      />
    </div>
  );
}

function save(fileName: string, csv: string) {
  // The mark at the start is how Excel knows the file is UTF-8, or "José" opens as "JosÃ©".
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
