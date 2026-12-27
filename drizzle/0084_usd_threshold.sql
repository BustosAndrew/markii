-- Every yearly threshold is counted in US dollars (D134): each sale is turned into dollars at the rate on the day.
CREATE TABLE "exchange_rates" (
	"currency" text PRIMARY KEY NOT NULL,
	"per_usd" numeric(18, 8) NOT NULL,
	"published_on" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exchange_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_records" ADD COLUMN "fee_converted_minor" integer;--> statement-breakpoint
-- The European Central Bank's reference rates for 2026-12-24, so sales are counted before the nightly job first runs.
INSERT INTO "exchange_rates" ("currency", "per_usd", "published_on") VALUES
  ('AUD', 1.53454885, '2026-12-24'),
  ('BRL', 5.64918186, '2026-12-24'),
  ('CAD', 1.43637214, '2026-12-24'),
  ('CHF', 0.86479663, '2026-12-24'),
  ('CNY', 6.67910238, '2026-12-24'),
  ('CZK', 22.90135577, '2026-12-24'),
  ('DKK', 6.98906031, '2026-12-24'),
  ('EUR', 0.93501636, '2026-12-24'),
  ('GBP', 0.78277700, '2026-12-24'),
  ('HKD', 7.83777466, '2026-12-24'),
  ('HUF', 341.82328191, '2026-12-24'),
  ('IDR', 18428.85460496, '2026-12-24'),
  ('ILS', 3.30275830, '2026-12-24'),
  ('INR', 92.89434315, '2026-12-24'),
  ('ISK', 126.97522207, '2026-12-24'),
  ('JPY', 161.95418420, '2026-12-24'),
  ('KRW', 1334.75455820, '2026-12-24'),
  ('MXN', 19.93641889, '2026-12-24'),
  ('MYR', 4.15904628, '2026-12-24'),
  ('NOK', 9.97101449, '2026-12-24'),
  ('NZD', 1.85647499, '2026-12-24'),
  ('PHP', 64.10472183, '2026-12-24'),
  ('PLN', 4.13679289, '2026-12-24'),
  ('RON', 5.00130902, '2026-12-24'),
  ('SEK', 10.50771388, '2026-12-24'),
  ('SGD', 1.29911173, '2026-12-24'),
  ('THB', 33.91023843, '2026-12-24'),
  ('TRY', 51.60402057, '2026-12-24'),
  ('ZAR', 17.75044413, '2026-12-24');
--> statement-breakpoint
-- `converted_minor` was in the account's currency and is now in US cents. What a sale in another currency was worth on
-- its day was never kept, so those stay uncounted, as they were. No live account has recorded a sale yet.
UPDATE "usage_records" SET
  "converted_minor" = CASE WHEN upper("currency") = 'USD' THEN "amount_minor" END,
  "fx_rate" = CASE WHEN upper("currency") = 'USD' THEN 1 END,
  "fee_converted_minor" = CASE WHEN upper("currency") = 'USD' THEN "fee_minor" END;--> statement-breakpoint
-- A saved copy of the old totals. The next read adds them up afresh, and the nightly job saves them again.
DELETE FROM "t12_net_sales";
