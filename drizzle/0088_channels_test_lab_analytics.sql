-- Channels, the Test Lab and sales analytics (D159 to D162).
-- Everything is added: nothing already stored is changed or removed. The one index rebuilt
-- (traffic_site_idx) gains the date, which every page view count filters on.
CREATE TABLE "channel_feeds" (
	"id" serial PRIMARY KEY NOT NULL,
	"site_id" integer NOT NULL,
	"channel" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_read_at" timestamp with time zone,
	"last_read_by" text
);
--> statement-breakpoint
CREATE TABLE "search_terms" (
	"id" serial PRIMARY KEY NOT NULL,
	"site_id" integer NOT NULL,
	"day" date NOT NULL,
	"term" text NOT NULL,
	"searches" integer DEFAULT 1 NOT NULL,
	"found" integer NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shop_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"site_id" integer NOT NULL,
	"kind" text NOT NULL,
	"cart_id" integer NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "test_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"site_id" integer NOT NULL,
	"scenario_id" integer,
	"query" text NOT NULL,
	"profile" text NOT NULL,
	"model" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "test_scenarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"site_id" integer NOT NULL,
	"name" text NOT NULL,
	"query" text NOT NULL,
	"profile" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "traffic_site_idx";--> statement-breakpoint
ALTER TABLE "agent_traffic" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "brand" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "gtin" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "condition" text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_feeds" ADD CONSTRAINT "channel_feeds_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_terms" ADD CONSTRAINT "search_terms_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_events" ADD CONSTRAINT "shop_events_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_scenario_id_test_scenarios_id_fk" FOREIGN KEY ("scenario_id") REFERENCES "public"."test_scenarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_scenarios" ADD CONSTRAINT "test_scenarios_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_feeds_uq" ON "channel_feeds" USING btree ("site_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "search_terms_uq" ON "search_terms" USING btree ("site_id","day","term");--> statement-breakpoint
CREATE INDEX "search_terms_day_idx" ON "search_terms" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "shop_events_cart_uq" ON "shop_events" USING btree ("cart_id","kind");--> statement-breakpoint
CREATE INDEX "shop_events_site_idx" ON "shop_events" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "shop_events_created_idx" ON "shop_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "test_runs_site_idx" ON "test_runs" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "test_runs_scenario_idx" ON "test_runs" USING btree ("scenario_id");--> statement-breakpoint
CREATE INDEX "test_runs_created_idx" ON "test_runs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "test_scenarios_name_uq" ON "test_scenarios" USING btree ("site_id","name");--> statement-breakpoint
CREATE INDEX "traffic_site_idx" ON "agent_traffic" USING btree ("site_id","created_at");--> statement-breakpoint
ALTER TABLE "channel_feeds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "search_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shop_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "test_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "test_scenarios" ENABLE ROW LEVEL SECURITY;
