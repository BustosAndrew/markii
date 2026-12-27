-- What a delivery rate's and a discount's amounts are in (D122). Until now they were a bare number, read as
-- whatever currency the cart was in: 500 was $5.00 to one customer and ¥500 to the next.
--
-- Rows from before this get the store's main currency, by the rule in lib/commerce/store-currency.ts: the
-- organization's own if the store sells in it, otherwise the one most of its products are priced in, and the
-- organization's while there are no products. A store that sells in one currency charges exactly what it did.
ALTER TABLE "discounts" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD COLUMN "currency" text;--> statement-breakpoint
CREATE TEMP TABLE "main_currency" AS
SELECT s.id AS site_id, coalesce(
  (SELECT upper(p.currency) FROM products p WHERE p.site_id = s.id
   GROUP BY upper(p.currency) ORDER BY (upper(p.currency) = upper(o.currency)) DESC, count(*) DESC, upper(p.currency) LIMIT 1),
  upper(o.currency)
) AS currency
FROM sites s JOIN organizations o ON o.id = s.org_id;--> statement-breakpoint
UPDATE "discounts" d SET currency = m.currency FROM "main_currency" m WHERE m.site_id = d.site_id;--> statement-breakpoint
UPDATE "shipping_rates" r SET currency = m.currency FROM "shipping_zones" z JOIN "main_currency" m ON m.site_id = z.site_id WHERE z.id = r.zone_id;--> statement-breakpoint
DROP TABLE "main_currency";--> statement-breakpoint
ALTER TABLE "discounts" ALTER COLUMN "currency" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "shipping_rates" ALTER COLUMN "currency" SET NOT NULL;
