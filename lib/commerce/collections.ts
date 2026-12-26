import { and, asc, desc, eq, gt, ilike, lt, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { products, type Collection, type CollectionRule } from "../db";
import { ruleStockSql } from "./live-stock";

/**
 * Automated-collection rule evaluation (§18.2).
 *
 * `docs/API.md` lists six rule fields — `title`, `tag`, `price`, `stock`,
 * `vendor`, `type`. **Products currently carry only three of them.** There are no
 * `tag`, `vendor`, or `type` columns, so a rule on those fields cannot match
 * anything.
 *
 * Rather than accept such a rule and silently return an empty collection — which
 * looks like "the feature is broken" and wastes an afternoon — validation rejects
 * them with a message saying why. They become available when the product model
 * grows those fields.
 */

export const SUPPORTED_RULE_FIELDS = ["title", "price", "stock", "sku"] as const;
export const UNSUPPORTED_RULE_FIELDS = ["tag", "vendor", "type"] as const;

/**
 * Column each rule field maps to. `title` is the product's name. **`stock` is
 * the storefront's number** (`lib/commerce/live-stock.ts`): the ledger's for a
 * product with variants, never the legacy counter variant stock does not move —
 * or an "In stock" collection would show a sold-out product and hide a restocked
 * one. It stays a number: a variant sold past zero still has stock 0 here, and a
 * product with no count (D61) more than any rule asks for.
 */
const COLUMN = {
  title: products.name,
  price: products.priceCents,
  stock: ruleStockSql(),
  sku: products.sku,
} as const;

const NUMERIC_FIELDS = new Set(["price", "stock"]);

/**
 * One rule → one SQL condition.
 *
 * Returns `null` for a combination that cannot be expressed (e.g. `contains` on
 * a number), so the caller can reject it rather than silently dropping it — a
 * dropped rule widens the collection, which is the dangerous direction.
 */
export function ruleToCondition(rule: CollectionRule, forCartId?: number): SQL | null {
  const column = COLUMN[rule.field];
  // A column or, for stock, an expression: compared through the one signature both satisfy.
  const left: SQLWrapper = rule.field === "stock" ? ruleStockSql(forCartId) : column;
  const isNumeric = NUMERIC_FIELDS.has(rule.field);

  if (isNumeric) {
    const n = Number(rule.value);
    if (!Number.isFinite(n)) return null;
    switch (rule.op) {
      case "eq":
        return eq(left, n);
      case "gt":
        return gt(left, n);
      case "lt":
        return lt(left, n);
      default:
        return null; // contains / starts_with are meaningless on a number
    }
  }

  switch (rule.op) {
    case "eq":
      return eq(left, rule.value);
    case "contains":
      return ilike(column, `%${rule.value}%`);
    case "starts_with":
      return ilike(column, `${rule.value}%`);
    default:
      return null; // gt / lt are meaningless on text
  }
}

/**
 * Combines a collection's rules with its `all`/`any` match mode. With `forCartId`, a
 * stock rule counts what that cart's own checkout holds as still there.
 */
export function rulesToCondition(
  rules: CollectionRule[],
  match: "all" | "any",
  forCartId?: number,
): { condition: SQL | null; invalid: CollectionRule[] } {
  const invalid: CollectionRule[] = [];
  const conditions: SQL[] = [];

  for (const rule of rules) {
    const c = ruleToCondition(rule, forCartId);
    if (c) conditions.push(c);
    else invalid.push(rule);
  }

  if (conditions.length === 0) return { condition: null, invalid };
  return {
    condition: match === "any" ? or(...conditions)! : and(...conditions)!,
    invalid,
  };
}

/**
 * Sort clause for a collection's `sortOrder`. Always ends on the id, so two pages of
 * one list never repeat a product. `best_selling` needs `unitsSold` joined, and
 * puts what has not sold last, newest first.
 */
export function collectionOrderBy(sortOrder: Exclude<Collection["sortOrder"], "manual">): SQL[] {
  switch (sortOrder) {
    case "price_asc":
      return [asc(products.priceCents), asc(products.id)];
    case "price_desc":
      return [desc(products.priceCents), asc(products.id)];
    case "created_desc":
      return [desc(products.createdAt), desc(products.id)];
    case "best_selling":
      return [sql`coalesce(sold.units, 0) desc`, desc(products.createdAt), desc(products.id)];
  }
}
