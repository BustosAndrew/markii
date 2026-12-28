import { count, desc, eq } from "drizzle-orm";
import { badRequest } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { itemsByOrder } from "@/lib/commerce/order-items";
import { MAX_EXPORT_ROWS, csvResponse, exportRefusal } from "@/lib/csv";
import { db, orders, products } from "@/lib/db";
import { resolveSite, serializeOrders, transactionFilters } from "@/lib/queries";
import { decimalMinor } from "@markii/renderer/money";

const COLUMNS = [
  "id",
  "order_number",
  "date",
  "product",
  "quantity",
  "amount",
  "currency",
  "provider",
  "status",
  "tx_hash",
  "agent",
  "refunded",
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
    const sold = await itemsByOrder(items.map((o) => o.id));

    return csvResponse(
      `${site.slug}-transactions.csv`,
      COLUMNS,
      items.map((o) => [
        o.id,
        o.number,
        o.createdAt instanceof Date ? o.createdAt.toISOString() : o.createdAt,
        sold.get(o.id)?.text ?? o.product?.name ?? "",
        sold.get(o.id)?.units ?? o.quantity,
        decimalMinor(o.amountCents, o.currency),
        o.currency,
        o.provider,
        o.status,
        o.txHash ?? "",
        o.agent.name,
        decimalMinor(o.refundedMinor, o.currency),
      ]),
    );
  },
  { permission: "commerce.read" },
);
