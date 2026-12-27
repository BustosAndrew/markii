import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api";
import { asSaveConflict, brokenUniqueRule } from "./conflict";

/** What Drizzle throws: the driver's error is its cause. */
const wrapped = (code: string, constraint_name?: string) =>
  Object.assign(new Error("Failed query"), { cause: Object.assign(new Error("duplicate key"), { code, constraint_name }) });

describe("two saves of the same thing at once (D141)", () => {
  it("finds the rule that was broken, wrapped or not", () => {
    expect(brokenUniqueRule(wrapped("23505", "products_site_slug_uq"))).toBe("products_site_slug_uq");
    expect(brokenUniqueRule({ code: "23505", constraint_name: "x" })).toBe("x");
    expect(brokenUniqueRule({ code: "23505" })).toBe("");
    expect(brokenUniqueRule(wrapped("23503", "products_site_slug_uq"))).toBeNull();
    expect(brokenUniqueRule(null)).toBeNull();
    expect(brokenUniqueRule(new Error("x"))).toBeNull();
  });

  it("says what already exists, and never names the database's rule", () => {
    const e = asSaveConflict(wrapped("23505", "products_site_slug_uq")) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 409, code: "CONFLICT", message: "Another product on this store already uses that address." });
    const other = asSaveConflict(wrapped("23505", "something_new_uq")) as ApiError;
    expect(other.status).toBe(409);
    expect(other.message).not.toContain("something_new_uq");
  });

  it("leaves every other failure as it was", () => {
    const e = new Error("disk full");
    expect(asSaveConflict(e)).toBe(e);
  });

  it("only words rules the schema has", () => {
    const schema = readFileSync("lib/db/schema.ts", "utf8");
    const words = readFileSync("lib/db/conflict.ts", "utf8").match(/^ {2}(\w+_uq):/gm)!.map((l) => l.trim().slice(0, -1));
    expect(words.length).toBeGreaterThan(10);
    for (const name of words) expect(schema, name).toContain(`"${name}"`);
  });
});
