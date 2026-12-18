DROP INDEX "cart_lines_cart_item_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "cart_lines_cart_item_uq" ON "cart_lines" USING btree ("cart_id","product_id","variant_id","add_on_ids");