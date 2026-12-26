CREATE TABLE "owed_licence_keys" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"order_id" integer NOT NULL,
	"order_line_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"variant_id" integer,
	"units" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owed_licence_keys_units_positive" CHECK ("owed_licence_keys"."units" > 0)
);
--> statement-breakpoint
ALTER TABLE "owed_licence_keys" ADD CONSTRAINT "owed_licence_keys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owed_licence_keys" ADD CONSTRAINT "owed_licence_keys_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owed_licence_keys" ADD CONSTRAINT "owed_licence_keys_order_line_id_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."order_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owed_licence_keys" ADD CONSTRAINT "owed_licence_keys_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owed_licence_keys" ADD CONSTRAINT "owed_licence_keys_variant_id_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "owed_licence_keys_product_idx" ON "owed_licence_keys" USING btree ("product_id","order_id");--> statement-breakpoint
CREATE INDEX "owed_licence_keys_order_idx" ON "owed_licence_keys" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "owed_licence_keys_line_idx" ON "owed_licence_keys" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX "owed_licence_keys_variant_idx" ON "owed_licence_keys" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "owed_licence_keys_org_idx" ON "owed_licence_keys" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "owed_licence_keys" ENABLE ROW LEVEL SECURITY;
