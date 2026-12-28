-- Chargeback Assist (D166): whether a dispute was replied to, and when the merchant was last reminded.
-- Added empty: null means not known. Nothing already stored is changed or removed.
ALTER TABLE "disputes" ADD COLUMN "replied" boolean;--> statement-breakpoint
ALTER TABLE "disputes" ADD COLUMN "reminded_at" timestamp with time zone;