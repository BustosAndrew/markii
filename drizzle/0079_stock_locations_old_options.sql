ALTER TABLE "sites" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
-- One default stock location for every store (D104). Several marked default: the oldest stays, as sales already chose it.
UPDATE "locations" l SET "is_default" = false
WHERE l."is_default" AND EXISTS (
  SELECT 1 FROM "locations" older WHERE older."site_id" = l."site_id" AND older."is_default" AND older."id" < l."id"
);--> statement-breakpoint
-- None marked default: the oldest, for the same reason.
UPDATE "locations" l SET "is_default" = true
WHERE NOT EXISTS (SELECT 1 FROM "locations" o WHERE o."site_id" = l."site_id" AND (o."is_default" OR o."id" < l."id"));--> statement-breakpoint
INSERT INTO "locations" ("site_id", "name", "is_default")
SELECT s."id", 'Main', true FROM "sites" s
WHERE NOT EXISTS (SELECT 1 FROM "locations" l WHERE l."site_id" = s."id");--> statement-breakpoint
CREATE UNIQUE INDEX "locations_site_default_uq" ON "locations" USING btree ("site_id") WHERE "locations"."is_default";--> statement-breakpoint
-- Variants left behind by options removed before this (D105): they no longer match their product's options.
UPDATE "variants" v SET "archived_at" = now()
WHERE v."option_values" <> '{}'::jsonb AND (
  EXISTS (
    SELECT 1 FROM "product_options" o
    WHERE o."product_id" = v."product_id" AND NOT coalesce(o."values" ? (v."option_values" ->> o."name"), false)
  )
  OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(v."option_values") AS used("name")
    WHERE NOT EXISTS (SELECT 1 FROM "product_options" o WHERE o."product_id" = v."product_id" AND o."name" = used."name")
  )
);--> statement-breakpoint
-- A product left with none is sold as itself again, at the price and with the stock it was being sold with.
UPDATE "products" p SET "stock" = old."stock", "price_cents" = old."price"
FROM (
  SELECT v."product_id", min(v."price_minor") AS "price", greatest(0, coalesce(sum((
    SELECT sum(l."available_delta") FROM "inventory_ledger" l WHERE l."variant_id" = v."id"
  )), 0))::int AS "stock"
  FROM "variants" v GROUP BY v."product_id" HAVING bool_and(v."archived_at" IS NOT NULL)
) old
WHERE old."product_id" = p."id";
