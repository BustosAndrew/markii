ALTER TABLE "customer_memberships" ADD COLUMN "renewal_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer_memberships" ADD COLUMN "renewal_failed_invoice_id" text;