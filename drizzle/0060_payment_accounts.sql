ALTER TABLE "checkout_sessions" ADD COLUMN "stripe_account_id" text;--> statement-breakpoint
ALTER TABLE "customer_memberships" ADD COLUMN "stripe_account_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stripe_account_id" text;--> statement-breakpoint
-- Until now an org's payments were always looked up on whichever account was
-- connected, so that account is recorded for everything already taken (D56).
UPDATE "checkout_sessions" c SET "stripe_account_id" = i."config" ->> 'accountId'
  FROM "sites" s JOIN "integrations" i ON i."org_id" = s."org_id" AND i."provider" = 'stripe'
  WHERE c."site_id" = s."id" AND c."provider" = 'stripe';--> statement-breakpoint
UPDATE "orders" o SET "stripe_account_id" = i."config" ->> 'accountId'
  FROM "sites" s JOIN "integrations" i ON i."org_id" = s."org_id" AND i."provider" = 'stripe'
  WHERE o."site_id" = s."id" AND o."provider" = 'stripe';--> statement-breakpoint
UPDATE "customer_memberships" m SET "stripe_account_id" = i."config" ->> 'accountId'
  FROM "customers" c JOIN "sites" s ON s."id" = c."site_id"
  JOIN "integrations" i ON i."org_id" = s."org_id" AND i."provider" = 'stripe'
  WHERE m."customer_id" = c."id" AND m."stripe_subscription_id" IS NOT NULL;
