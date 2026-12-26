/**
 * How many rows one export may contain.
 *
 * Past this an export is **refused**, never cut short. A CSV that stops at row
 * 10,000 looks exactly like a complete one, and it is the file that ends up with
 * an accountant. Streaming would only move the problem: a stream that hits the
 * function's time limit also arrives looking finished.
 */
export const MAX_EXPORT_ROWS = 10_000;

/** Why an export this size is refused, or null when it fits. */
export function exportRefusal(total: number, narrowWith: string, what = "orders"): string | null {
  if (total <= MAX_EXPORT_ROWS) return null;
  return (
    `This export would contain ${total.toLocaleString("en-US")} ${what}, over the ` +
    `${MAX_EXPORT_ROWS.toLocaleString("en-US")} limit. Narrow it with ${narrowWith} — ` +
    "a truncated CSV would look complete."
  );
}

/**
 * Excel runs a cell that starts like a formula, and shoppers choose their own names.
 * An apostrophe in front makes it text. Phone numbers and negative amounts start
 * with + or - too, and hold nothing a formula could use, so they are left alone.
 */
function inert(s: string): string {
  return /^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().,-]*$/.test(s)) ? `'${s}` : s;
}

function cell(v: unknown): string {
  const s = v == null ? "" : inert(String(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvText(columns: readonly string[], rows: unknown[][]): string {
  return [columns, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** A finished file, as a download. */
export function csvResponse(fileName: string, columns: readonly string[], rows: unknown[][]): Response {
  return new Response(csvText(columns, rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName}"`,
      /** Never a shared cache: this is one org's ledger. */
      "cache-control": "private, no-store",
    },
  });
}
