-- Shoppers who asked a store to stop its cart reminders (D150), and unexpected server errors for the daily report (D151).
CREATE TABLE "cart_reminder_opt_outs" (
	"site_id" integer NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_reminder_opt_outs_site_id_email_pk" PRIMARY KEY("site_id","email")
);
--> statement-breakpoint
CREATE TABLE "server_errors" (
	"hour" timestamp with time zone NOT NULL,
	"fingerprint" text NOT NULL,
	"place" text NOT NULL,
	"message" text NOT NULL,
	"stops_sales" boolean DEFAULT false NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "server_errors_hour_fingerprint_pk" PRIMARY KEY("hour","fingerprint")
);
--> statement-breakpoint
ALTER TABLE "cart_reminder_opt_outs" ADD CONSTRAINT "cart_reminder_opt_outs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_reminder_opt_outs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "server_errors" ENABLE ROW LEVEL SECURITY;
