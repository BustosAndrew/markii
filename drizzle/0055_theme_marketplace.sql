CREATE TABLE "theme_listing_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"listing_id" integer NOT NULL,
	"version" integer NOT NULL,
	"package_path" text NOT NULL,
	"theme_id" text NOT NULL,
	"documents" integer NOT NULL,
	"images" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "theme_listings" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"source_site_id" integer,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"preview_images" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"price_minor" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"review_note" text,
	"latest_version" integer DEFAULT 0 NOT NULL,
	"listed_version" integer,
	"created_by" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "theme_purchases" (
	"id" serial PRIMARY KEY NOT NULL,
	"listing_id" integer NOT NULL,
	"buyer_org_id" text NOT NULL,
	"version" integer NOT NULL,
	"price_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"seller_account_id" text NOT NULL,
	"checkout_session_id" text,
	"payment_intent_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_by" text NOT NULL,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "theme_listing_versions" ADD CONSTRAINT "theme_listing_versions_listing_id_theme_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."theme_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_listings" ADD CONSTRAINT "theme_listings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_listings" ADD CONSTRAINT "theme_listings_source_site_id_sites_id_fk" FOREIGN KEY ("source_site_id") REFERENCES "public"."sites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_purchases" ADD CONSTRAINT "theme_purchases_listing_id_theme_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."theme_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_purchases" ADD CONSTRAINT "theme_purchases_buyer_org_id_organizations_id_fk" FOREIGN KEY ("buyer_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "theme_listing_versions_listing_version_uq" ON "theme_listing_versions" USING btree ("listing_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "theme_listings_slug_uq" ON "theme_listings" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "theme_listings_org_idx" ON "theme_listings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "theme_listings_status_idx" ON "theme_listings" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "theme_purchases_session_uq" ON "theme_purchases" USING btree ("checkout_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "theme_purchases_paid_uq" ON "theme_purchases" USING btree ("listing_id","buyer_org_id") WHERE "theme_purchases"."status" = 'paid';--> statement-breakpoint
CREATE INDEX "theme_purchases_buyer_idx" ON "theme_purchases" USING btree ("buyer_org_id");--> statement-breakpoint
ALTER TABLE "theme_listings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "theme_listing_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "theme_purchases" ENABLE ROW LEVEL SECURITY;
