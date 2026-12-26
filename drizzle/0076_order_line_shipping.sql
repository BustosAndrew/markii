ALTER TABLE "order_lines" ADD COLUMN "requires_shipping" boolean;--> statement-breakpoint
-- Past lines get the rule a new sale uses (`linesShip` in lib/commerce/fulfillment.ts, D92), read from
-- the catalogue as it is now. A product since deleted counts as shipping.
UPDATE "order_lines" l SET "requires_shipping" = EXISTS (
  SELECT 1
  FROM (
    SELECT l."product_id" AS product_id, l."variant_id" AS variant_id
    UNION ALL
    SELECT (a->>'productId')::int, (a->>'variantId')::int
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l."add_ons") = 'array' THEN l."add_ons" ELSE '[]'::jsonb END) a
  ) sold
  LEFT JOIN "variants" v ON v."id" = sold.variant_id
  LEFT JOIN "products" p ON p."id" = sold.product_id
  WHERE coalesce(
    v."requires_shipping",
    p."requires_shipping",
    NOT (
      p."grants_tier_id" IS NOT NULL
      OR EXISTS (SELECT 1 FROM "product_digital_assets" d WHERE d."product_id" = p."id")
      OR EXISTS (SELECT 1 FROM "licence_keys" k WHERE k."product_id" = p."id")
    )
  )
);--> statement-breakpoint
-- Then every itemised order's status, as `fulfillmentStatusOf` works it out.
UPDATE "orders" o SET "fulfillment_status" = CASE
  WHEN s.left_to_ship = 0 AND s.sent THEN 'fulfilled'
  WHEN s.left_to_ship = 0 THEN 'not_required'
  WHEN s.sent THEN 'partially_fulfilled'
  ELSE 'unfulfilled'
END
FROM (
  SELECT "order_id",
    sum(CASE WHEN "requires_shipping" THEN greatest("quantity" - "quantity_fulfilled" - "quantity_refunded", 0) ELSE 0 END) AS left_to_ship,
    bool_or("quantity_fulfilled" > 0) AS sent
  FROM "order_lines" GROUP BY "order_id"
) s
WHERE s."order_id" = o."id";--> statement-breakpoint
-- An order with no lines has nothing to send once all of it is given back.
UPDATE "orders" o SET "fulfillment_status" = 'not_required'
WHERE o."financial_status" = 'refunded' AND o."fulfillment_status" = 'unfulfilled'
  AND NOT EXISTS (SELECT 1 FROM "order_lines" l WHERE l."order_id" = o."id");
