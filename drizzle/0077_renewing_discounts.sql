ALTER TABLE "discount_redemptions" ADD COLUMN "stripe_subscription_id" text;--> statement-breakpoint
ALTER TABLE "discounts" ADD COLUMN "renewing_memberships" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "discount_redemptions_discount_subscription_uq" ON "discount_redemptions" USING btree ("discount_id","stripe_subscription_id");