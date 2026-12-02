CREATE TABLE "theme_licence_sites" (
	"id" serial PRIMARY KEY NOT NULL,
	"purchase_id" integer NOT NULL,
	"listing_id" integer NOT NULL,
	"site_id" integer NOT NULL,
	"bound_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "theme_purchases_paid_uq";--> statement-breakpoint
ALTER TABLE "theme_listings" ADD COLUMN "licence_options" jsonb DEFAULT '[{"stores":null,"priceMinor":0}]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "theme_purchases" ADD COLUMN "store_limit" integer;--> statement-breakpoint
ALTER TABLE "theme_licence_sites" ADD CONSTRAINT "theme_licence_sites_purchase_id_theme_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."theme_purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_licence_sites" ADD CONSTRAINT "theme_licence_sites_listing_id_theme_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."theme_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_licence_sites" ADD CONSTRAINT "theme_licence_sites_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "theme_licence_sites_listing_site_uq" ON "theme_licence_sites" USING btree ("listing_id","site_id");--> statement-breakpoint
CREATE INDEX "theme_licence_sites_purchase_idx" ON "theme_licence_sites" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "theme_purchases_listing_buyer_idx" ON "theme_purchases" USING btree ("listing_id","buyer_org_id");--> statement-breakpoint
CREATE INDEX "theme_purchases_payment_intent_idx" ON "theme_purchases" USING btree ("payment_intent_id");--> statement-breakpoint
ALTER TABLE "theme_licence_sites" ENABLE ROW LEVEL SECURITY;
