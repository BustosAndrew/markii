import { describe, expect, it } from "vitest";
import { describeError, errorLines, isNotAnError, safeMessage } from "./describe";

/** What is kept of an unexpected error (D151): enough to find it, and nothing about a person. */

const boom = new Error("boom");
const at = (path: string, params?: Record<string, string>, method = "POST") => describeError(boom, { method, path, params });

describe("where it happened", () => {
  it("is the route, never the address, which can hold a cart's or a download's token", () => {
    expect(at("/api/cart/tok_secret/discount", { site: "tea", token: "tok_secret" }).place).toBe("Storefront POST /api/cart/[token]/discount");
    expect(at("/api/products/42", { idOrSlug: "42" }, "PATCH").place).toBe("Markii PATCH /api/products/[idOrSlug]");
    expect(at("/api/download/a%2Fb", { site: "tea", token: "a/b" }).place).toBe("Storefront POST /api/download/[token]");
  });

  it("is the same however a storefront was reached, and in every language", () => {
    const places = [
      at("/api/checkout/session", { site: "tea" }),
      at("/fr/api/checkout/session", { site: "tea" }),
      at("/_sites/tea/api/checkout/session", { site: "tea" }),
      at("/_sites/[site]/api/checkout/session"),
      at("/%5Fsites/[site]/api/checkout/session/route"),
    ];
    expect(new Set(places.map((p) => p.fingerprint)).size).toBe(1);
    expect(places[0]).toMatchObject({ place: "Storefront POST /api/checkout/session", stopsSales: true, store: "tea" });
    expect(places[3].store).toBeNull();
  });

  it("knows where shoppers pay, even at a store called cart", () => {
    for (const path of ["/cart", "/api/cart", "/api/cart/x", "/api/checkout", "/api/checkout/subscription"]) {
      expect(at(path, { site: "tea" }).stopsSales, path).toBe(true);
    }
    for (const path of ["/", "/p/cart", "/cartography", "/account", "/api/search"]) {
      expect(at(path, { site: "tea" }).stopsSales, path).toBe(false);
    }
    expect(at("/_sites/cart/cart", { site: "cart" })).toMatchObject({ place: "Storefront POST /cart", stopsSales: true });
    expect(at("/_sites/cart/p/tea", { site: "cart", slug: "tea" }).stopsSales).toBe(false);
    // The dashboard's own routes are never a shopper's.
    expect(at("/api/checkout").stopsSales).toBe(false);
  });
});

describe("what it says", () => {
  it("describes a database error by its cause, never the query and its values", () => {
    const cause = Object.assign(new Error('relation "server_errors" does not exist'), { name: "i", code: "42P01" });
    const query = new Error("Failed query: insert into orders values ($1)\nparams: zelda@example.com,12 Hyrule Lane", { cause });
    expect(safeMessage(query)).toBe('42P01: relation "server_errors" does not exist');
    expect(safeMessage(new Error("Failed query: x\nparams: zelda@example.com"))).toBe("A database query failed.");
  });

  it("takes out anything that could be somebody's", () => {
    const value = Object.assign(new Error('invalid input syntax for type integer: "Zelda"'), { code: "22P02" });
    expect(safeMessage(value)).toBe("22P02: invalid input syntax for type integer: [value]");
    expect(safeMessage(new SyntaxError(`Unexpected token 'Z', "Zelda" is not valid JSON`))).not.toContain("Zelda");
    const text = safeMessage(
      new Error('No answer for zelda@example.com from 203.0.113.9 about "12 Hyrule Lane" at https://a.example/x?key=1, order 123456, cart 4f9a1c2e-1111-4222-8333-abcdefabcdef'),
    );
    for (const gone of ["zelda", "203.0", "Hyrule", "key=1", "123456", "4f9a1c2e"]) expect(text, gone).not.toContain(gone);
    expect(text).toContain("https://a.example");
  });

  it("keeps what helps find it", () => {
    expect(safeMessage(new TypeError("Cannot read properties of undefined (reading 'slug')"))).toBe(
      "TypeError: Cannot read properties of undefined (reading 'slug')",
    );
    expect(safeMessage("just text")).toBe("Something that is not an error was thrown.");
    expect(safeMessage(new Error("x".repeat(900))).length).toBeLessThanOrEqual(300);
  });

  it("is one error from one build to the next, which shortens class names differently", () => {
    const named = (name: string, more = {}) => safeMessage(Object.assign(new Error("m"), { name, ...more }));
    expect(named("i", { code: "42P01" })).toBe(named("l", { code: "42P01" }));
    expect(named("i")).toBe(named("ab"));
  });

  it("is one error however many shoppers meet it", () => {
    const one = (id: string) => describeError(new Error(`Cart ${id} has no currency`), { method: "GET", path: "/cart", params: { site: "tea" } });
    expect(one("4f9a1c2e-1111-4222-8333-abcdefabcdef").fingerprint).toBe(one("9b8c7d6e-2222-4333-9444-fedcbafedcba").fingerprint);
  });
});

it("passes over Next's own signals and people who left", () => {
  expect(isNotAnError({ digest: "NEXT_REDIRECT;replace;/x" })).toBe(true);
  expect(isNotAnError(Object.assign(new Error("aborted"), { code: "ECONNRESET" }))).toBe(true);
  expect(isNotAnError(new DOMException("stop", "AbortError"))).toBe(true);
  // A dropped connection to the database has the same code and is an error.
  expect(isNotAnError(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))).toBe(false);
  expect(isNotAnError(boom)).toBe(false);
});

it("puts what stops sales first in the report, then the most frequent", () => {
  const row = (place: string, times: number, stopsSales = false) => ({ place, message: "m", times, stopsSales });
  expect(errorLines([row("a", 2), row("b", 9), row("c", 1, true)])).toEqual(["c: m", "b: m (9 times)", "a: m (2 times)"]);
});
