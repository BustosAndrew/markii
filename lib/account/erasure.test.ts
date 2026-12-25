import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { schemaTables } from "../store-export/spec";
import { ERASED_DIRECTLY, KEPT } from "./erasure";

describe("what erasing an account does to each table", () => {
  const tables = schemaTables();
  const keyOf = new Map<PgTable, string>([...tables].map(([key, table]) => [table, key]));

  /** Deleted, by name or because a row it hangs from is and the database takes it along. */
  const goes = new Set<string>(ERASED_DIRECTLY);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [key, table] of tables) {
      if (goes.has(key)) continue;
      const taken = getTableConfig(table).foreignKeys.some(
        (fk) => fk.onDelete === "cascade" && fk.reference().columns.every((c) => c.notNull) && goes.has(keyOf.get(fk.reference().foreignTable)!),
      );
      if (taken) {
        goes.add(key);
        grew = true;
      }
    }
  }

  it("is decided for every table: it goes, or it is kept for a stated reason", () => {
    const undecided = [...tables.keys()].filter((key) => !goes.has(key) && !(key in KEPT));
    expect(undecided, "delete the new table in lib/account/erase.ts, or say in KEPT why it stays").toEqual([]);
    expect([...ERASED_DIRECTLY, ...Object.keys(KEPT)].filter((key) => !tables.has(key))).toEqual([]);
  });

  it("keeps nothing that the deletions would take with them", () => {
    expect(Object.keys(KEPT).filter((key) => goes.has(key))).toEqual([]);
  });
});
