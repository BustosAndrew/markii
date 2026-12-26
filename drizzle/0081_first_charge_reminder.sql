ALTER TABLE "customer_memberships" ADD COLUMN "first_charge_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer_memberships" ADD COLUMN "first_charge_reminded_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "customer_memberships_first_charge_idx" ON "customer_memberships" USING btree ("first_charge_at") WHERE first_charge_at is not null;