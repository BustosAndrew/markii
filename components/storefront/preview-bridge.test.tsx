import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridgeScript } from "./preview-bridge-script";

/**
 * The script that runs inside the builder's preview, run as it is served. What
 * it must get right: only the editor can talk to it, a link does not lead away
 * from the page being edited, a drop is only ever somewhere the editor allowed,
 * and a shopper's page (Browse) is left alone.
 */

const EDITOR = "https://app.test";
let sent: Record<string, unknown>[];
const last = (type: string) => sent.filter((m) => m.type === type).at(-1);

/** Boxes, since a test page has no layout: two stacked texts, then an empty column. */
const BOX: Record<string, [number, number, number, number]> = {
  n_root: [0, 0, 400, 600],
  n_sec: [0, 0, 400, 300],
  n_head: [20, 60, 360, 40],
  n_btn: [20, 140, 360, 40],
  n_empty: [0, 300, 400, 300],
};

function start() {
  document.body.innerHTML = `<a id="plain" href="#menu">Menu</a><main class="mk-page" data-mk-node="n_root" data-mk-doc="7">
    <section data-mk-node="n_sec"><h1 data-mk-node="n_head">Hello</h1><a data-mk-node="n_btn" href="#shop">Shop</a></section>
    <section data-mk-node="n_empty"></section></main>`;
  for (const [id, [left, top, width, height]] of Object.entries(BOX)) {
    document.querySelector<HTMLElement>(`[data-mk-node="${id}"]`)!.getBoundingClientRect = () =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  }
  document.elementFromPoint = (x, y) =>
    ["n_btn", "n_head", "n_empty", "n_sec", "n_root"]
      .map((id) => ({ id, b: BOX[id] }))
      .filter(({ b }) => x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3])
      .map(({ id }) => document.querySelector(`[data-mk-node="${id}"]`))[0] ?? null;
  // Every listener the script adds goes with it, so one test's copy does not answer the next one's.
  const add = window.addEventListener.bind(window);
  const gone = new AbortController();
  vi.spyOn(window, "addEventListener").mockImplementation(((t: string, f: EventListener, o?: unknown) => add(t, f, { capture: o === true, signal: gone.signal })) as never);
  vi.spyOn(window.parent, "postMessage").mockImplementation(((m: Record<string, unknown>, origin: string) => {
    expect(origin).toBe(EDITOR);
    sent.push(m);
  }) as never);
  new Function(bridgeScript(EDITOR))();
  vi.mocked(window.addEventListener).mockRestore();
  return () => gone.abort();
}
const tell = (data: unknown, origin = EDITOR) => window.dispatchEvent(new MessageEvent("message", { data, origin }));
const state = (over: Record<string, unknown> = {}) =>
  tell({ type: "markii:state", edit: true, canEdit: true, canMove: true, canAsk: true, selected: [], primary: null, label: "", scale: 1, empties: [], ...over });
const el = (id: string) => document.querySelector<HTMLElement>(`[data-mk-node="${id}"]`)!;
const pointer = (type: string, at: Element, x: number, y: number) =>
  at.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons: type === "pointermove" ? 1 : 0, clientX: x, clientY: y }));
const click = (at: Element, init: MouseEventInit = {}) => at.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...init }));

let end: () => void;
beforeEach(() => {
  sent = [];
  end = start();
});
afterEach(() => {
  end();
  document.querySelectorAll("[data-mk-tools]").forEach((x) => x.remove());
  vi.restoreAllMocks();
});

describe("a click in the preview", () => {
  it("selects the block and its document, and does not follow the link", () => {
    state();
    expect(click(el("n_btn"))).toBe(false);
    expect(last("markii:select")).toMatchObject({ nodeId: "n_btn", docId: "7", add: false });
    click(el("n_head"), { ctrlKey: true });
    expect(last("markii:select")).toMatchObject({ nodeId: "n_head", add: true });
  });

  it("is a shopper's click when browsing, and before the editor has said otherwise", () => {
    expect(click(el("n_btn"))).toBe(true);
    state({ edit: false });
    expect(click(el("n_btn"))).toBe(true);
    expect(last("markii:select")).toBeUndefined();
  });

  it("listens to the editor and to nobody else", () => {
    tell({ type: "markii:state", edit: true }, "https://evil.test");
    expect(click(el("n_btn"))).toBe(true);
    expect(document.querySelector("[data-mk-tools]")).toBeNull();
  });

  it("never marks an element of the page, which React owns", () => {
    const before = document.body.innerHTML;
    state({ selected: ["n_head"], primary: "n_head", label: "Heading" });
    expect(document.body.innerHTML).toBe(before);
    expect(document.head.innerHTML).toContain('[data-mk-node="n_head"]{outline');
  });
});

describe("a drag in the preview", () => {
  const drag = (id: string, x: number, y: number, parents: string[]) => {
    const [l, t] = BOX[id];
    pointer("pointerdown", el(id), l + 5, t + 5);
    pointer("pointermove", el(id), l + 30, t + 30);
    tell({ type: "markii:slots", ids: [id], parents });
    pointer("pointermove", el(id), x, y);
    pointer("pointerup", el(id), x, y);
  };

  it("asks what takes the block, then says which neighbour it was dropped beside", () => {
    state();
    drag("n_btn", 100, 65, ["n_sec", "n_empty"]);
    expect(last("markii:drag-start")).toMatchObject({ nodeId: "n_btn", docId: "7" });
    expect(last("markii:drop")).toEqual({ type: "markii:drop", parentId: "n_sec", refId: "n_head", after: false });
    // The click a browser sends after the drag selects nothing.
    click(el("n_btn"));
    expect(last("markii:select")).toBeUndefined();
  });

  it("drops into an empty container", () => {
    state();
    drag("n_btn", 100, 450, ["n_sec", "n_empty"]);
    expect(last("markii:drop")).toMatchObject({ parentId: "n_empty", refId: null });
  });

  it("offers nothing the editor did not allow", () => {
    state();
    drag("n_btn", 100, 450, []);
    expect(last("markii:drop")).toBeUndefined();
    expect(last("markii:drag-end")).toBeTruthy();
  });

  it("goes to the container around one that does not take it", () => {
    state();
    drag("n_sec", 100, 560, ["n_root"]);
    expect(last("markii:drop")).toMatchObject({ parentId: "n_root", refId: "n_empty", after: true });
  });

  it("ends when the button was let go outside the frame", () => {
    state();
    pointer("pointerdown", el("n_btn"), 25, 145);
    pointer("pointermove", el("n_btn"), 60, 170);
    tell({ type: "markii:slots", ids: ["n_btn"], parents: ["n_sec"] });
    el("n_btn").dispatchEvent(new MouseEvent("pointermove", { bubbles: true, buttons: 0, clientX: 100, clientY: 65 }));
    expect(last("markii:drag-end")).toBeTruthy();
    expect(last("markii:drop")).toBeUndefined();
  });

  it("does not start while the design cannot be changed", () => {
    state({ canMove: false });
    drag("n_btn", 100, 65, ["n_sec"]);
    expect(last("markii:drag-start")).toBeUndefined();
    expect(last("markii:drop")).toBeUndefined();
  });

  it("follows something dragged from the editor's own list", () => {
    state();
    tell({ type: "markii:slots", outside: true, parents: ["n_sec"] });
    tell({ type: "markii:over", x: 100, y: 170 });
    tell({ type: "markii:release", x: 100, y: 170 });
    expect(last("markii:drop")).toMatchObject({ parentId: "n_sec", refId: "n_btn", after: true });
    tell({ type: "markii:slots", outside: true, parents: ["n_sec"] });
    tell({ type: "markii:release", x: -20, y: 170 });
    expect(last("markii:drag-end")).toBeTruthy();
  });
});

describe("typing on the page", () => {
  const open = (text: string) => {
    state();
    click(el("n_head"));
    el("n_head").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    expect(last("markii:open-text")).toMatchObject({ nodeId: "n_head" });
    tell({ type: "markii:edit-text", nodeId: "n_head", text, max: 200 });
  };
  const press = (key: string) => el("n_head").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

  it("sends the new words on Enter", () => {
    open("Hello");
    el("n_head").textContent = "Good  morning ";
    press("Enter");
    expect(last("markii:text")).toEqual({ type: "markii:text", nodeId: "n_head", text: "Good morning" });
  });

  it("puts the old words back on Escape, and when nothing is left", () => {
    open("Hello");
    el("n_head").textContent = "Nope";
    press("Escape");
    expect(el("n_head").textContent).toBe("Hello");
    open("Hello");
    el("n_head").textContent = "  ";
    press("Enter");
    expect(el("n_head").textContent).toBe("Hello");
    expect(last("markii:text")).toBeUndefined();
  });

  it("will not type over a translation, which is not the block's own text", () => {
    open("Bonjour");
    press("Enter");
    expect(last("markii:text")).toBeUndefined();
    expect(last("markii:do")).toMatchObject({ what: "fields" });
  });
});

it("hands the editor its shortcuts, and keeps the page's own keys", () => {
  state({ selected: ["n_head"], primary: "n_head" });
  const press = (init: KeyboardEventInit) => el("n_head").dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  expect(press({ key: "Delete" })).toBe(false);
  expect(last("markii:key")).toMatchObject({ key: "delete" });
  expect(press({ key: "z", ctrlKey: true, shiftKey: true })).toBe(false);
  expect(last("markii:key")).toMatchObject({ key: "z", mod: true, shift: true });
  expect(press({ key: "PageDown" })).toBe(true);
  expect(press({ key: "r", ctrlKey: true })).toBe(true);
});
