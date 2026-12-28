-- What the daily check of Stripe, bounced email and merchants' domains last found (D158).
CREATE TABLE "connection_checks" (
	"key" text PRIMARY KEY NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"failing_since" timestamp with time zone,
	"told_at" timestamp with time zone,
	"seen_at" timestamp with time zone
);--> statement-breakpoint
ALTER TABLE "connection_checks" ENABLE ROW LEVEL SECURITY;
