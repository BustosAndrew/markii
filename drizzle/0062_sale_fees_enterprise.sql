ALTER TABLE "checkout_sessions" ADD COLUMN "sales_fee" jsonb;--> statement-breakpoint
ALTER TABLE "fee_assessments" ADD COLUMN "taken_at_sale_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "enterprise_terms" jsonb;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "fee_collection" text DEFAULT 'per_sale' NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_records" ADD COLUMN "fee_minor" integer;