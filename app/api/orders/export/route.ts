import { count, desc, eq } from "drizzle-orm";
import { badRequest } from "@/lib/api";
import { decimalMinor } from "@markii/renderer/money";
import { orgHandler } from "@/lib/auth/handler";
import { itemsByOrder } from "@/lib/commerce/order-items";
import { MAX_EXPORT_ROWS, csvResponse, exportRefusal } from "@/lib/csv";
import { db, orders, products } from "@/lib/db";
import { orderListFilters, serializeOrders } from "@/lib/queries";

const COLUMNS = [
  "id",
  "order_number",
  "created_at",
  "site",
  "status",
  "financial_status",
  "fulfillment_status",
  "payment_rail",
  "currency",
  "subtotal",
  "discount",
  "tax",
  "shipping",
  "total",
  "refunded",
  "email",
  "shipping_method",
  "ship_to_name",
  "ship_to_line1",
  "ship_to_line2",
  "ship_to_city",
  "ship_to_region",
  "ship_to_postal_code",
  "ship_to_country",
  "ship_to_phone",
  "product",
  "quantity",
  "tx_hash",
  "agent",
] as const;

/**
 * `GET /api/orders/export` (§13) — the order list as `text/csv`.
 *
 * Same filters as `GET /api/orders`, from the same builder, so the file matches
 * the screen it was launched from.
 *
 * **Money is written per row against its own currency's exponent** (D31), never
 * a `/100`: a JPY order has no decimal places and a two-decimal cell would
 * inflate it a hundredfold in whatever the merchant imports this into. Amounts
 * are plain decimals with no symbol or grouping — `$1,523.00` is two columns in
 * a comma-separated file.
 */
export const GET = orgHandler(
  async (req, { session, orgId }) => {
    const sp = new URL(req.url).searchParams;
    const where = orderListFilters({ orgId, storeIds: session.storeIds }, sp);

    const [countRow] = await db
      .select({ c: count() })
      .from(orders)
      .leftJoin(products, eq(orders.productId, products.id))
      .where(where);
    const refusal = exportRefusal(Number(countRow?.c ?? 0), "from/to or siteId");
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

    const lines = items.map((o, i) => {
      const { shippingAddress: to, shippingMethod } = rows[i].order;
      const money = (minor: number) => decimalMinor(minor, o.currency);
      return [
        o.id,
        o.number,
        o.createdAt instanceof Date ? o.createdAt.toISOString() : o.createdAt,
        o.site?.name ?? "",
        o.status,
        o.financialStatus,
        o.fulfillmentStatus,
        /** The rail, named. x402 and Stripe are peers, never "payment method". */
        o.provider,
        o.currency,
        money(o.subtotalMinor),
        money(o.discountMinor),
        money(o.taxMinor),
        money(o.shippingMinor),
        money(o.amountCents),
        money(o.refundedMinor),
        o.email ?? "",
        shippingMethod ?? "",
        to?.name ?? "",
        to?.line1 ?? "",
        to?.line2 ?? "",
        to?.city ?? "",
        to?.province ?? "",
        to?.postalCode ?? "",
        to?.country ?? "",
        to?.phone ?? "",
        sold.get(o.id)?.text ?? o.product?.name ?? "",
        sold.get(o.id)?.units ?? o.quantity,
        o.txHash ?? "",
        o.agent.name,
      ];
    });

    const stamp = new Date().toISOString().slice(0, 10);
    return csvResponse(`markii-orders-${stamp}.csv`, COLUMNS, lines);
  },
  { permission: "commerce.read" },
);
