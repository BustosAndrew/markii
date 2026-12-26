CREATE INDEX "agent_sessions_site_idx" ON "agent_sessions" USING btree ("site_id") WHERE "agent_sessions"."site_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_traffic_product_idx" ON "agent_traffic" USING btree ("product_id") WHERE "agent_traffic"."product_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_usage_session_idx" ON "agent_usage" USING btree ("session_id") WHERE "agent_usage"."session_id" is not null;--> statement-breakpoint
CREATE INDEX "cart_lines_product_idx" ON "cart_lines" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "cart_lines_variant_idx" ON "cart_lines" USING btree ("variant_id") WHERE "cart_lines"."variant_id" is not null;--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id") WHERE "categories"."parent_id" is not null;--> statement-breakpoint
CREATE INDEX "checkout_sessions_customer_idx" ON "checkout_sessions" USING btree ("customer_id") WHERE "checkout_sessions"."customer_id" is not null;--> statement-breakpoint
CREATE INDEX "checkout_sessions_order_idx" ON "checkout_sessions" USING btree ("order_id") WHERE "checkout_sessions"."order_id" is not null;--> statement-breakpoint
CREATE INDEX "customer_memberships_order_idx" ON "customer_memberships" USING btree ("order_id") WHERE "customer_memberships"."order_id" is not null;--> statement-breakpoint
CREATE INDEX "discount_redemptions_order_idx" ON "discount_redemptions" USING btree ("order_id") WHERE "discount_redemptions"."order_id" is not null;--> statement-breakpoint
CREATE INDEX "disputes_site_idx" ON "disputes" USING btree ("site_id") WHERE "disputes"."site_id" is not null;--> statement-breakpoint
CREATE INDEX "download_grants_order_line_idx" ON "download_grants" USING btree ("order_line_id") WHERE "download_grants"."order_line_id" is not null;--> statement-breakpoint
CREATE INDEX "file_uploads_site_idx" ON "file_uploads" USING btree ("site_id") WHERE "file_uploads"."site_id" is not null;--> statement-breakpoint
CREATE INDEX "inventory_reservations_location_idx" ON "inventory_reservations" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "licence_keys_variant_idx" ON "licence_keys" USING btree ("variant_id") WHERE "licence_keys"."variant_id" is not null;--> statement-breakpoint
CREATE INDEX "licence_keys_order_line_idx" ON "licence_keys" USING btree ("order_line_id") WHERE "licence_keys"."order_line_id" is not null;--> statement-breakpoint
CREATE INDEX "licence_keys_customer_idx" ON "licence_keys" USING btree ("customer_id") WHERE "licence_keys"."customer_id" is not null;--> statement-breakpoint
CREATE INDEX "order_lines_variant_idx" ON "order_lines" USING btree ("variant_id") WHERE "order_lines"."variant_id" is not null;--> statement-breakpoint
CREATE INDEX "order_lines_location_idx" ON "order_lines" USING btree ("location_id") WHERE "order_lines"."location_id" is not null;--> statement-breakpoint
CREATE INDEX "orders_product_idx" ON "orders" USING btree ("product_id") WHERE "orders"."product_id" is not null;--> statement-breakpoint
CREATE INDEX "product_digital_assets_variant_idx" ON "product_digital_assets" USING btree ("variant_id") WHERE "product_digital_assets"."variant_id" is not null;--> statement-breakpoint
CREATE INDEX "theme_licence_sites_site_idx" ON "theme_licence_sites" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "theme_listings_source_site_idx" ON "theme_listings" USING btree ("source_site_id") WHERE "theme_listings"."source_site_id" is not null;--> statement-breakpoint
CREATE INDEX "usage_records_site_idx" ON "usage_records" USING btree ("site_id") WHERE "usage_records"."site_id" is not null;--> statement-breakpoint
-- Everyone who bought without signing in is on the customer list, first seen at their first order (D113).
-- Left out: orders from before the account last erased a customer. Who that was is not kept, and bringing
-- somebody back after they asked to be removed is worse than a missing row.
INSERT INTO "customers" ("site_id", "email", "created_at")
SELECT o."site_id", lower(o."email"), min(o."created_at")
FROM "orders" o
JOIN "sites" s ON s."id" = o."site_id"
WHERE o."customer_id" IS NULL AND o."email" LIKE '%_@_%' AND o."status" IN ('success', 'cancel')
  AND NOT EXISTS (
    SELECT 1 FROM "action_invocations" a
    WHERE a."org_id" = s."org_id" AND a."ok" AND a."action_id" IN ('customers.delete', 'customers.eraseByOrder')
      AND a."occurred_at" > o."created_at"
  )
GROUP BY o."site_id", lower(o."email")
ON CONFLICT ("site_id", "email") DO NOTHING;
