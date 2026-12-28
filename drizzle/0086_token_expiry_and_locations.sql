-- API tokens that expire (D153), stock locations that can be removed (D154), and where a split order line's units left from (D155).
ALTER TABLE "api_tokens" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "stock_from" jsonb;