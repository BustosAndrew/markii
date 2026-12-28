import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boolParam, enumParam, handler } from "./api";

/**
 * The query-filter helpers, which decide what a list route does with input it
 * does not recognise.
 *
 * The rule they share: **an unrecognised filter value is a 400, never a silent
 * no-op**. Dropping it answers a question nobody asked with a list that looks
 * like the answer, and a person reading that screen cannot tell the difference.
 */

const sp = (qs: string) => new URLSearchParams(qs);

describe("boolParam", () => {
  it("reads true and false", () => {
    expect(boolParam(sp("ok=true"), "ok")).toBe(true);
    expect(boolParam(sp("ok=false"), "ok")).toBe(false);
  });

  it("is undefined when the param is absent — no filter, not false", () => {
    expect(boolParam(sp(""), "ok")).toBeUndefined();
  });

  /** `buildQuery` drops empty params, so an empty one means the filter is off. */
  it("treats an empty value as no filter", () => {
    expect(boolParam(sp("ok="), "ok")).toBeUndefined();
  });

  /**
   * The regression this replaced. `v === "true"` made every one of these
   * silently `false`, so `?enabled=yes` returned the *disabled* products — the
   * opposite of the request, presented as a real answer.
   */
  it.each(["yes", "1", "TRUE", "no", "0", "tru"])(
    "refuses %s rather than reading it as false",
    (value) => {
      expect(() => boolParam(sp(`ok=${value}`), "ok")).toThrowError(/invalid ok/);
    },
  );

  it("names the parameter and the allowed values in the refusal", () => {
    expect(() => boolParam(sp("enabled=yes"), "enabled")).toThrowError(
      /invalid enabled: expected true or false/,
    );
  });
});

describe("enumParam", () => {
  const tiers = ["read", "low", "medium", "high"] as const;

  it("returns an allowed value", () => {
    expect(enumParam(sp("riskTier=high"), "riskTier", tiers)).toBe("high");
  });

  it("is undefined when absent or empty", () => {
    expect(enumParam(sp(""), "riskTier", tiers)).toBeUndefined();
    expect(enumParam(sp("riskTier="), "riskTier", tiers)).toBeUndefined();
  });

  it("refuses a value outside the set and lists what was allowed", () => {
    expect(() => enumParam(sp("riskTier=wizard"), "riskTier", tiers)).toThrowError(
      /invalid riskTier: expected one of read, low, medium, high/,
    );
  });
});

describe("a body that is not JSON", () => {
  /**
   * A route that parses for itself answers `500` to junk, and at checkout that emails
   * an alert (D151). Found by sending one to the built app: the test below passed.
   */
  it("is read by every route through parseJson or req.json", () => {
    const routes = (readdirSync("app", { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts") && !/[\\/]webhooks[\\/]/.test(f));
    expect(routes.length).toBeGreaterThan(100);
    const own = routes.filter((f) => /JSON\.parse\((raw|\(await req)/.test(readFileSync(`app/${f}`, "utf8")));
    expect(own).toEqual([]);
  });

  const route = handler(async (req) => Response.json(await req.json()));
  const post = (body: string) => route(new Request("http://localhost/api/x", { method: "POST", body }), { params: Promise.resolve({}) });

  it("is the sender's mistake, not Markii's: a 400, where it was a 500", async () => {
    const res = await post("{oops");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({ code: "VALIDATION_ERROR", details: { reason: "The request body is not valid JSON." } });
    // The first call loads the whole route wrapper, which can take over 5 seconds on a busy machine.
  }, 30_000);

  it("does not get in the way of one that is", async () => {
    expect(await (await post('{"a":1}')).json()).toEqual({ a: 1 });
  });
});
