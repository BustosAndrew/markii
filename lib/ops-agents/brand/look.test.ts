import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "../../actions/types";

/** What the brand agent may look at, and what is left behind afterwards (D170, D171). */

const own = (name: string, org = "org_1") => `https://files.test/${org}/${name}`;
const state = vi.hoisted(() => ({
  store: [] as { url: string; usedIn: string[] }[],
  uploads: [] as string[],
  shot: {} as Record<string, unknown>,
  shoots: [] as unknown[],
  closed: 0,
}));

vi.mock("../../builder/pictures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../builder/pictures")>()),
  storePictures: async () => state.store,
}));
vi.mock("../../builder/preview", () => ({ createPreviewSession: async () => ({ url: "https://preview.test/t/key/shop" }) }));
vi.mock("../../builder/screenshot", () => ({
  DraftCamera: class {
    async shoot(input: unknown) {
      state.shoots.push(input);
      return state.shot;
    }
    async close() {
      state.closed++;
    }
  },
}));
vi.mock("../../builder/theme-assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../builder/theme-assets")>()),
  ownImagePath: (url: string, orgId: string) => (url.startsWith(`https://files.test/${orgId}/`) ? url : null),
}));
vi.mock("../../storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../storage")>()),
  isStorageConfigured: () => true,
  listFiles: async () => ({ files: state.uploads.map((path, i) => ({ path, uploadedAt: new Date(Date.UTC(2026, 0, i + 1)) })) }),
  publicMediaUrl: (path: string) => `https://files.test/${path}`,
}));
vi.mock("./picture-files", () => ({
  SHEET_SIZE: 12,
  // The second would not open.
  contactSheet: async (items: unknown[]) => ({ jpeg: Buffer.from("sheet"), pictures: items.map((_, i) => (i === 1 ? null : {})) }),
  smallPicture: async () => ({ jpeg: Buffer.from("large"), width: 1200, height: 800 }),
}));

const { brandLook } = await import("./look");
const { AGENT_MAX_LOOKS_PER_TURN } = await import("../config");

const look = (storeIds: "all" | number[] = "all") =>
  brandLook({ orgId: "org_1", userId: "usr_1", scope: { orgId: "org_1", storeIds } as never, site: { id: 7, slug: "shop" } });

/** Runs a tool as the SDK does: what is stored, and what the model is given. */
async function use(tools: ReturnType<typeof look>["tools"], name: keyof ReturnType<typeof look>["tools"], input: Record<string, unknown>, id = "call_1") {
  const t = tools[name] as unknown as {
    inputSchema: { parse: (v: unknown) => unknown };
    execute: (v: unknown, o: { toolCallId: string }) => Promise<{ status: string; message?: string }>;
    toModelOutput: (v: unknown) => { type: string; value: { type: string; text?: string; data?: { data: string } }[] };
  };
  const output = await t.execute(t.inputSchema.parse(input), { toolCallId: id });
  const model = t.toModelOutput({ toolCallId: id, input, output });
  return { output, model, text: Array.isArray(model.value) ? (model.value[0].text ?? "") : JSON.stringify(model.value) };
}

beforeEach(() => {
  state.store = [
    { url: own("chair.jpg"), usedIn: ['product "Chair"'] },
    { url: "https://old-shop.test/hero.jpg", usedIn: ['page "Home"'] },
  ];
  state.uploads = ["org_1/00000000-0000-4000-8000-000000000001.jpg"];
  state.shot = { ok: true, jpeg: Buffer.from("page"), width: 10, height: 10, page: { part: 1, parts: 2, from: 0, to: 3200, height: 5000, columns: 1 }, missing: [] };
  state.shoots = [];
  state.closed = 0;
});

describe("looking at the draft", () => {
  it("gives the model the picture and stores only that it looked", async () => {
    const { tools } = look();
    const { output, model, text } = await use(tools, "view_page", { path: "/pages/about", device: "phone" });
    expect(output).toEqual({ status: "shown" });
    expect(model.type).toBe("content");
    expect(model.value[1].data!.data).toBe(Buffer.from("page").toString("base64"));
    expect(text).toContain("Part 1 of 2");
    expect(state.shoots).toEqual([{ path: "/pages/about", device: "phone", part: 1, nodeId: undefined }]);
    // A later turn replays the stored result, with no picture to go with it.
    const later = look().tools.view_page as unknown as { toModelOutput: (v: unknown) => { type: string; value: string } };
    expect(later.toModelOutput({ toolCallId: "call_1", input: {}, output })).toMatchObject({ type: "text", value: expect.stringContaining("Look again") });
  });

  it("says a picture could not be taken, and why, rather than that one was", async () => {
    state.shot = { ok: false, reason: "no_browser", message: "This deployment cannot take pictures of pages." };
    expect((await use(look().tools, "view_page", {})).output.status).toBe("unavailable");
    state.shot = { ok: false, reason: "not_shown", message: "No page there." };
    expect((await use(look().tools, "view_page", {})).output).toEqual({ status: "refused", message: "No page there." });
  });

  it("stops at the turn's limit, across all three tools, and closes the browser when told", async () => {
    const { tools, close } = look();
    for (let i = 0; i < AGENT_MAX_LOOKS_PER_TURN; i++) {
      const name = i % 2 ? "view_page" : "list_pictures";
      expect((await use(tools, name, {}, `c${i}`)).output.status).toBe("shown");
    }
    expect((await use(tools, "look_at_picture", { url: own("chair.jpg") }, "last")).output.status).toBe("limit_reached");
    await close();
    expect(state.closed).toBe(1);
  });
});

describe("the store's pictures", () => {
  it("lists each address, where it is used, and which would not open, and stores none of them", async () => {
    const { output, text } = await use(look().tools, "list_pictures", {});
    expect(output).toEqual({ status: "shown" });
    expect(text).toContain(`1. ${own("chair.jpg")} — product "Chair"`);
    expect(text).toContain('2. https://old-shop.test/hero.jpg — page "Home" (could not be opened)');
    expect(text).toContain("not used in this store, uploaded 2026-01-01");
  });

  it("finds a product's by name, and nothing that is not one", async () => {
    const { text } = await use(look().tools, "list_pictures", { from: "products", query: "chair" });
    expect(text).toContain("Pictures 1 to 1 of 1.");
    expect((await use(look().tools, "list_pictures", { from: "store", query: "chair" })).output.status).toBe("refused");
  });

  /** Uploads belong to the organization, so the others' stores' are among them (D52). */
  it("keeps unused uploads from someone limited to some of its stores", async () => {
    expect((await use(look([7]).tools, "list_pictures", {})).text).not.toContain("not used in this store");
    expect((await use(look([7]).tools, "list_pictures", { from: "unused" })).output.status).toBe("refused");
  });

  it("opens one of the store's or the organization's, and no other", async () => {
    const { tools } = look();
    for (const url of [own("new.jpg"), "https://old-shop.test/hero.jpg"]) {
      expect((await use(tools, "look_at_picture", { url }, url)).text).toContain("1200 by 800");
    }
    for (const url of [own("x.jpg", "org_2"), "https://elsewhere.test/a.jpg", "http://169.254.169.254/"]) {
      expect((await use(tools, "look_at_picture", { url }, url)).output.status, url).toBe("refused");
    }
  });
});

describe("a picture an agent puts in the draft", () => {
  /** Every query finds nothing: a store with no pictures of its own. */
  const emptyDb: unknown = new Proxy(() => {}, {
    get: (_t, key) => (key === "then" ? (done: (rows: unknown[]) => void) => done([]) : () => emptyDb),
  });
  const ctx = (type: "agent" | "user") => ({ db: emptyDb, actor: { type, id: "usr_1", orgId: "org_1" } }) as unknown as ActionContext;

  it("is one the organization uploaded, or was already there; a person may link to anything", async () => {
    const { assertOwnPictures } = await vi.importActual<typeof import("../../builder/pictures")>("../../builder/pictures");
    const outside = "https://images.elsewhere.test/a.jpg";
    await expect(assertOwnPictures(ctx("agent"), 7, [], [own("a.jpg")])).resolves.toBeUndefined();
    await expect(assertOwnPictures(ctx("agent"), 7, [outside], [outside])).resolves.toBeUndefined();
    await expect(assertOwnPictures(ctx("user"), 7, [], [outside])).resolves.toBeUndefined();
    await expect(assertOwnPictures(ctx("agent"), 7, [], [outside])).rejects.toMatchObject({ status: 400, details: { reason: "outside_picture", url: outside } });
    await expect(assertOwnPictures(ctx("agent"), 7, [], [own("a.jpg", "org_2")])).rejects.toMatchObject({ status: 400 });
  });

  it("is found wherever in the page it sits", async () => {
    const { picturesInTree } = await import("../../builder/pictures");
    const tree = {
      id: "n_root000000",
      type: "root",
      props: {},
      children: [
        { id: "n_a000000001", type: "image", props: { src: own("one.jpg"), alt: "" } },
        { id: "n_a000000002", type: "section", props: {}, children: [{ id: "n_a000000003", type: "html", props: { html: `<img src="${own("two.jpg")}" alt="">` } }] },
      ],
    };
    expect(picturesInTree(tree as never).sort()).toEqual([own("one.jpg"), own("two.jpg")]);
  });
});
