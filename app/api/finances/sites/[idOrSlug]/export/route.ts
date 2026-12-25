import { count, desc, eq } from "drizzle-orm";
import { badRequest } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { MAX_EXPORT_ROWS, csvResponse, exportRefusal } from "@/lib/csv";
import { db, orders, products } from "@/lib/db";
import { resolveSite, serializeOrders, transactionFilters } from "@/lib/queries";
import { decimalMinor } from "@markii/renderer/money";

const COLUMNS = [
  "id",
  "date",
  "product",
  "quantity",
  "amount",
  "currency",
  "provider",
  "status",
  "tx_hash",
  "agent",
] as const;

/** `GET /api/finances/sites/:idOrSlug/export` (§7) — one store's transactions, whole or refused. */
export const GET = orgHandler(
  async (req, { params, orgId }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    const where = transactionFilters(site.id, new URL(req.url).searchParams);

    const [counted] = await db
      .select({ c: count() })
      .from(orders)
      .leftJoin(products, eq(orders.productId, products.id))
      .where(where);
    const refusal = exportRefusal(Number(counted?.c ?? 0), "from/to");
    if (refusal) throw badRequest(refusal);

    const rows = await db
      .select({ order: orders })
      .from(orders)
      .leftJoin(products, eq(orders.productId, products.id))
      .where(where)
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(MAX_EXPORT_ROWS);
    const items = await serializeOrders(rows.map((r) => r.order));

    return csvResponse(
      `${site.slug}-transactions.csv`,
      COLUMNS,
      items.map((o) => [
        o.id,
        o.createdAt instanceof Date ? o.createdAt.toISOString() : o.createdAt,
        o.product?.name ?? "",
        o.quantity,
        decimalMinor(o.amountCents, o.currency),
        o.currency,
        o.provider,
        o.status,
        o.txHash ?? "",
        o.agent.name,
      ]),
    );
  },
  { permission: "commerce.read" },
);
