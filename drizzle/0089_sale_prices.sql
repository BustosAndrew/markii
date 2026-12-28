-- A regular price for products without variants (D164). Variants already have theirs.
-- Added empty: nothing already stored is changed or removed.
ALTER TABLE "products" ADD COLUMN "compare_at_minor" integer;