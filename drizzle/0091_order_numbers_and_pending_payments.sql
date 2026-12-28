-- Order numbers per store (D167), who gets a store's emails (D168), bank payments that take days (D169).
-- Every order already placed keeps the number it had: its id. Nothing stored is removed.
ALTER TABLE "checkout_sessions" ADD COLUMN "payment_pending_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkout_sessions" ADD COLUMN "payment_pending_told_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "alert_staff_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "next_order_number" integer DEFAULT 1001 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "number" integer;--> statement-breakpoint
UPDATE "orders" SET "number" = "id";--> statement-breakpoint
UPDATE "sites" SET "next_order_number" = GREATEST(1001, o."last" + 1)
FROM (SELECT "site_id", max("id") AS "last" FROM "orders" GROUP BY "site_id") o
WHERE o."site_id" = "sites"."id";--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
-- In the database, so every insert gets one, including from code deployed before this. Two sales at
-- once take turns on the store's row, so a number is never given twice. One that is supplied (a store
-- being imported) is kept, and the count moves past it.
CREATE FUNCTION "assign_order_number"() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.number IS NOT NULL THEN
    UPDATE public.sites SET next_order_number = NEW.number + 1
    WHERE id = NEW.site_id AND next_order_number <= NEW.number;
  ELSE
    UPDATE public.sites SET next_order_number = next_order_number + 1
    WHERE id = NEW.site_id
    RETURNING next_order_number - 1 INTO NEW.number;
    NEW.number := coalesce(NEW.number, NEW.id);
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "orders_assign_number" BEFORE INSERT ON "orders" FOR EACH ROW EXECUTE FUNCTION "assign_order_number"();--> statement-breakpoint
CREATE INDEX "checkout_sessions_pending_idx" ON "checkout_sessions" USING btree ("site_id","payment_pending_at") WHERE "checkout_sessions"."payment_pending_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_site_number_uq" ON "orders" USING btree ("site_id","number");
