ALTER TABLE "checkout_sessions" ADD COLUMN "shipping_method" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipping_address" jsonb;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipping_method" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "requires_shipping" boolean;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "weight_grams" integer;--> statement-breakpoint
-- Orders placed before this kept the address only on their checkout (D88).
UPDATE "orders" SET "shipping_address" = s."shipping_address"
FROM "checkout_sessions" s
WHERE s."order_id" = "orders"."id" AND s."shipping_address" IS NOT NULL;
