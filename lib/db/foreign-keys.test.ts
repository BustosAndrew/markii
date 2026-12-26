import { getTableConfig, type PgColumn } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { schemaTables } from "../store-export/spec";

/**
 * Every link to another table starts an index (D115). Postgres makes none for
 * the linking side, so deleting a product, an order or a store read the whole of
 * each table that names it, holding its locks for as long as that took.
 */
describe("foreign keys", () => {
  it("each have an index that starts with their column", () => {
    const missing = [...schemaTables().values()].flatMap((table) => {
      const c = getTableConfig(table);
      const leads = new Set([
        ...c.indexes.map((i) => (i.config.columns[0] as PgColumn).name),
        ...c.uniqueConstraints.map((u) => u.columns[0].name),
        ...c.primaryKeys.map((p) => p.columns[0].name),
        ...c.columns.filter((col) => col.primary || col.isUnique).map((col) => col.name),
      ]);
      return c.foreignKeys
        .map((f) => f.reference().columns[0].name)
        .filter((name) => !leads.has(name))
        .map((name) => `${c.name}.${name}`);
    });
    expect(missing, "add an index() on it in lib/db/schema.ts").toEqual([]);
  });
});
