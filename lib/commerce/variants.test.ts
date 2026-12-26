import { describe, expect, it } from "vitest";
import type { Variant } from "../db";
import { optionKey, planMatrix, type OptionSpec, type OptionValues } from "./variants";

/** What an edit to a product's options does to the variants it already has (D105). */
const opt = (name: string, ...values: string[]): OptionSpec => ({ name, values, position: 0 });
const axes = (...specs: OptionSpec[]) => specs.map((s, position) => ({ ...s, position }));
const variant = (id: number, optionValues: OptionValues, archived = false) =>
  ({ id, optionValues, title: String(id), archivedAt: archived ? new Date() : null }) as Variant;

const plan = (before: OptionSpec[], existing: Variant[], after: OptionSpec[]) => {
  const p = planMatrix(after, existing, before);
  return {
    keep: Object.fromEntries(p.keep.map((k) => [k.id, k.title])),
    restored: p.keep.filter((k) => k.restored).map((k) => k.id),
    create: p.create.map((c) => c.title),
    removed: p.removed.map((v) => v.id),
  };
};

const size = axes(opt("Size", "S", "M"));
const sm = [variant(1, { Size: "S" }), variant(2, { Size: "M" })];

describe("planMatrix", () => {
  it("keeps what still matches, creates what is new and takes off sale what is gone", () => {
    expect(plan(size, sm, axes(opt("Size", "M", "L")))).toEqual({ keep: { 2: "M" }, restored: [], create: ["L"], removed: [1] });
  });

  it("brings back the variant an option had when it is put back, rather than a new one", () => {
    const existing = [variant(1, { Size: "S" }), variant(2, { Size: "M" }, true)];
    expect(plan(axes(opt("Size", "S")), existing, size)).toEqual({ keep: { 1: "S", 2: "M" }, restored: [2], create: [], removed: [] });
  });

  it("does not report one already off sale as removed again", () => {
    expect(plan(size, [...sm, variant(3, { Size: "L" }, true)], size)).toEqual({ keep: { 1: "S", 2: "M" }, restored: [], create: [], removed: [] });
  });

  it("starts existing variants at the first value of an added option", () => {
    const after = axes(opt("Size", "S", "M"), opt("Color", "Navy", "Red"));
    expect(plan(size, sm, after)).toEqual({ keep: { 1: "S / Navy", 2: "M / Navy" }, restored: [], create: ["S / Red", "M / Red"], removed: [] });
  });

  it("prefers the variant that was once exactly that over one becoming it", () => {
    const after = axes(opt("Size", "S", "M"), opt("Color", "Navy"));
    const existing = [...sm, variant(9, { Size: "S", Color: "Navy" }, true)];
    expect(plan(size, existing, after)).toEqual({ keep: { 9: "S / Navy", 2: "M / Navy" }, restored: [9], create: [], removed: [1] });
  });

  it("follows a renamed option, and a value added in the same edit is not a rename", () => {
    expect(plan(size, sm, axes(opt("Fit", "M", "S")))).toEqual({ keep: { 1: "S", 2: "M" }, restored: [], create: [], removed: [] });
    expect(plan(size, sm, axes(opt("Fit", "S", "M", "L")))).toEqual({ keep: {}, restored: [], create: ["S", "M", "L"], removed: [1, 2] });
  });

  it("drops an option only where that leaves one variant to be it", () => {
    const before = axes(opt("Size", "S", "M"), opt("Color", "Navy", "Red"));
    const existing = [variant(1, { Size: "S", Color: "Navy" }), variant(2, { Size: "M", Color: "Navy" }), variant(3, { Size: "M", Color: "Red" })];
    expect(plan(before, existing, size)).toEqual({ keep: { 1: "S" }, restored: [], create: ["M"], removed: [2, 3] });
  });

  it("never turns one option's variants into a different option's", () => {
    expect(plan(axes(opt("Size", "S")), [sm[0]], axes(opt("Color", "Navy")))).toEqual({ keep: {}, restored: [], create: ["Navy"], removed: [1] });
  });

  it("leaves none on sale when every option is removed", () => {
    expect(plan(size, sm, [])).toEqual({ keep: {}, restored: [], create: [], removed: [1, 2] });
  });

  it("leaves a variant its options never made alone", () => {
    const after = axes(opt("Size", "S"), opt("Color", "Navy"));
    expect(plan(axes(opt("Size", "S")), [variant(5, {}), variant(6, { Cut: "Slim" })], after).keep).toEqual({});
  });

  it("knows a combination whatever order its options are written in", () => {
    expect(optionKey({ Size: "S", Color: "Navy" })).toBe(optionKey({ Color: "Navy", Size: "S" }));
    expect(optionKey({ a: "b", c: "d" })).not.toBe(optionKey({ a: "b c=d" }));
  });
});
