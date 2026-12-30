import { describe, expect, it } from "vitest";
import type { BlockDescription, PageNode } from "@/lib/api/builder";
import { describeBlocks } from "@markii/renderer/blocks";
import { dropParents, dropPoint, emptyContainers, planBulkMove, staysPut, typeableText } from "./tree";

/** Editing on the page itself (D175): what a drag may do is decided here, from the real block registry. */

const registry = new Map((describeBlocks() as unknown as BlockDescription[]).map((b) => [b.type, b]));
const n = (id: string, type: string, children?: PageNode[], props: Record<string, unknown> = {}): PageNode => ({ id, type, props, ...(children ? { children } : {}) });
const page = n("root", "root", [
  n("s1", "section", [n("h1", "heading", undefined, { text: "Hello", level: 1 }), n("t1", "text", undefined, { markdown: "Some words" })]),
  n("s2", "section", [n("cols", "columns", [n("c1", "column", [n("b1", "button", undefined, { label: "Shop", href: "/" })]), n("c2", "column", [])])]),
]);

describe("where a drag may land", () => {
  it("offers every container that takes the block, and nothing that does not", () => {
    const heading = dropParents(page, ["heading"], registry, ["h1"]);
    expect(heading).toEqual(expect.arrayContaining(["s1", "s2", "c1", "c2"]));
    // Columns hold only columns, and a heading holds nothing.
    expect(heading).not.toContain("cols");
    expect(heading).not.toContain("t1");
  });

  it("never offers a block itself or anything inside it", () => {
    const section = dropParents(page, ["section"], registry, ["s2"]);
    expect(section).toContain("root");
    for (const id of ["s2", "cols", "c1", "c2"]) expect(section).not.toContain(id);
  });

  it("offers a container only while it has room", () => {
    const full = n("root", "root", [n("cols", "columns", ["a", "b", "c", "d"].map((id) => n(id, "column", []))), n("other", "columns", [n("e", "column", [])])]);
    expect(dropParents(full, ["column"], registry)).toEqual(["other"]);
    // Reordering the ones already there needs no room.
    expect(dropParents(full, ["column"], registry, ["a"])).toEqual(["cols", "other"]);
  });

  it("offers only what takes every dragged block", () => {
    expect(dropParents(page, ["heading", "column"], registry)).toEqual([]);
  });
});

describe("where a drop lands", () => {
  const drop = (id: string, place: Parameters<typeof dropPoint>[1]) => {
    const at = dropPoint(page, place)!;
    return planBulkMove(page, [id], at.parentId, at.index);
  };
  it("counts from the named neighbour, not from what is visible", () => {
    expect(drop("b1", { parentId: "s1", refId: "h1", after: true })).toEqual([{ nodeId: "b1", parentId: "s1", index: 1 }]);
    expect(drop("b1", { parentId: "s1", refId: "h1", after: false })).toEqual([{ nodeId: "b1", parentId: "s1", index: 0 }]);
    expect(drop("b1", { parentId: "c2", refId: null, after: false })).toEqual([{ nodeId: "b1", parentId: "c2", index: 0 }]);
  });
  it("knows a drop back in the same place, which saves nothing", () => {
    expect(staysPut(page, drop("h1", { parentId: "s1", refId: "t1", after: false })!)).toBe(true);
    expect(staysPut(page, drop("h1", { parentId: "s1", refId: "h1", after: true })!)).toBe(true);
    expect(staysPut(page, drop("h1", { parentId: "s1", refId: "t1", after: true })!)).toBe(false);
  });
  it("refuses a place that is not on this document any more", () => {
    expect(dropPoint(page, { parentId: "gone", refId: null, after: false })).toBeNull();
    expect(dropPoint(page, { parentId: "s1", refId: "gone", after: false })).toBeNull();
  });
});

it("finds the containers with nothing in them, and never a block that cannot hold one", () => {
  expect(emptyContainers(page, registry)).toEqual(["c2"]);
});

describe("text that can be typed over on the page", () => {
  it("is a heading's words or a button's, and nothing with more in it than is shown", () => {
    expect(typeableText(page.children![0].children![0], registry)).toMatchObject({ prop: "text", text: "Hello" });
    expect(typeableText(n("b", "button", undefined, { label: "Shop" }), registry)).toMatchObject({ prop: "label", text: "Shop" });
    expect(typeableText(page.children![0].children![1], registry)).toBeNull();
    expect(typeableText({ ...n("h", "heading", undefined, { text: "Name" }), bindings: { text: "product.name" } }, registry)).toBeNull();
  });
});
