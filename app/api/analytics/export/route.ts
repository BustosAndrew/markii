import { decimalMinor } from "@markii/renderer/money";
import { salesFunnel, storeSearches } from "@/lib/analytics/funnel";
import { conflict, dateRange, enumParam, intParam } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { csvResponse, exportRefusal, MAX_EXPORT_ROWS } from "@/lib/csv";

/**
 * `GET /api/analytics/export?what=sources|searches` (§14): the tables on the
 * Analytics page as a file. Sources have one row for each currency they sold in,
 * because two currencies have no sum.
 */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    const input = { orgId, siteId: intParam(sp, "siteId"), ...dateRange(sp) };
    const day = new Date().toISOString().slice(0, 10);
    if (enumParam(sp, "what", ["sources", "searches"]) === "searches") {
      const { top } = await storeSearches({ ...input, limit: MAX_EXPORT_ROWS + 1 });
      const refusal = exportRefusal(top.length, "from/to", "searches");
      if (refusal) throw conflict(refusal);
      return csvResponse(`searches-${day}.csv`, ["search", "times", "products_found", "last_searched"], top.map((r) => [r.term, r.searches, r.found, r.lastAt]));
    }
    const { sources } = await salesFunnel(input);
    return csvResponse(
      `sales-sources-${day}.csv`,
      ["source", "pages_opened", "carts", "checkouts", "orders", "currency", "sales_after_refunds"],
      sources.flatMap((s) => {
        const counts = [s.name, s.visits ?? "", s.carts, s.checkouts];
        if (s.sales.length === 0) return [[...counts, 0, "", ""]];
        // The counts are the source's, so they are on its first row only and still add up.
        return s.sales.map((t, i) => [
          ...(i === 0 ? counts : [s.name, "", "", ""]),
          t.orderCount,
          t.currency,
          decimalMinor(t.netMinor, t.currency),
        ]);
      }),
    );
  },
  { permission: "analytics.read" },
);
