import sharp from "sharp";
import type { UIMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, { status: number; body: Buffer }>());
vi.mock("../../builder/screenshot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../builder/screenshot")>()),
  loadForPage: async (url: string) => {
    const file = files.get(url);
    if (!file) throw new Error("refused");
    return { ...file, headers: {} };
  },
}));
vi.mock("../../builder/theme-assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../builder/theme-assets")>()),
  ownImagePath: (url: string, orgId: string) => (url.startsWith(`https://files.test/${orgId}/`) ? url : null),
}));

const { smallPicture, contactSheet } = await import("./picture-files");
const { assertOwnAttachments, withAttachmentsForModel } = await import("./attachments");
const { chatTurnSchema } = await import("../index");
const { MAX_CHAT_PICTURES } = await import("../../upload-limits");

/** The pictures a merchant attaches, and those the store has (D171). */

const plain = (width: number, height: number, color: string) =>
  sharp({ create: { width, height, channels: 3, background: color } });

beforeEach(() => files.clear());

describe("a picture made small", () => {
  it("fits the size asked for and reports the real one", async () => {
    files.set("https://a.test/wide.png", { status: 200, body: await plain(2000, 1000, "#c00").png().toBuffer() });
    const got = (await smallPicture("https://a.test/wide.png", 400))!;
    expect([got.width, got.height]).toEqual([2000, 1000]);
    const meta = await sharp(got.jpeg).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 400, 200]);
  });

  it("stands a phone's sideways photo up", async () => {
    files.set("https://a.test/tall.jpg", { status: 200, body: await plain(800, 600, "#0c0").withMetadata({ orientation: 6 }).jpeg().toBuffer() });
    const got = (await smallPicture("https://a.test/tall.jpg", 400))!;
    expect([got.width, got.height]).toEqual([600, 800]);
    const meta = await sharp(got.jpeg).metadata();
    expect([meta.width, meta.height]).toEqual([300, 400]);
  });

  it("answers null for what is missing or is not a picture", async () => {
    files.set("https://a.test/page.png", { status: 200, body: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
    files.set("https://a.test/gone.png", { status: 404, body: await plain(10, 10, "#000").png().toBuffer() });
    for (const name of ["page", "gone", "refused"]) expect(await smallPicture(`https://a.test/${name}.png`, 400), name).toBeNull();
  });
});

describe("the contact sheet", () => {
  it("puts each picture in its own place and names the ones that would not open", async () => {
    files.set("https://a.test/1.png", { status: 200, body: await plain(300, 300, "#ff0000").png().toBuffer() });
    files.set("https://a.test/5.png", { status: 200, body: await plain(300, 300, "#0000ff").png().toBuffer() });
    const { jpeg, pictures } = await contactSheet([1, 2, 3, 4, 5].map((n) => ({ n: n + 12, open: (edge) => smallPicture(`https://a.test/${n}.png`, edge) })));
    expect(pictures.map((p) => p && [p.width, p.height])).toEqual([[300, 300], null, null, null, [300, 300]]);
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([984, 488]);
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)].map((v) => (v > 128 ? 1 : 0));
    expect(at(120, 120)).toEqual([1, 0, 0]);
    expect(at(368, 120)).toEqual([1, 1, 1]);
    expect(at(120, 368)).toEqual([0, 0, 1]);
  });
});

describe("pictures attached to a message", () => {
  const owner = { orgId: "org_1", userId: "user_1" };
  const mine = "https://files.test/org_1/a.jpg";
  const file = (url: string, filename?: string) => ({ type: "file" as const, mediaType: "image/jpeg", url, filename });
  const user = (id: string, parts: UIMessage["parts"]): UIMessage => ({ id, role: "user", parts });

  it("are taken only from this organization's uploads", () => {
    expect(() => assertOwnAttachments([{ type: "text" }, file(mine)], "org_1")).not.toThrow();
    for (const url of [mine.replace("org_1", "org_2"), "https://elsewhere.test/a.jpg", "http://169.254.169.254/"]) {
      expect(() => assertOwnAttachments([file(url)], "org_1"), url).toThrow(/uploading it here/);
    }
  });

  it("are shown with the message they came in, and only named after that", async () => {
    const load = vi.fn(async () => ({ jpeg: Buffer.from("jpeg") }));
    const history = [
      user("m1", [file("https://files.test/org_1/old.jpg"), { type: "text", text: "Use this" }]),
      { id: "m2", role: "assistant", parts: [{ type: "text", text: "Done" }] } satisfies UIMessage,
      user("m3", [file(mine, 'shop" front.jpg'), { type: "text", text: "And this" }]),
    ];
    const out = await withAttachmentsForModel(history, owner, true, load);
    expect(load.mock.calls).toEqual([[mine, 768]]);
    expect(out[0].parts).toEqual([
      { type: "text", text: "Use this" },
      { type: "text", text: expect.stringMatching(/old\.jpg \(not shown again/) },
    ]);
    expect(out[1]).toBe(history[1]);
    expect(out[2].parts).toEqual([
      { type: "text", text: "And this" },
      // The name is the merchant's file name, so it is quoted: it cannot end the sentence it sits in.
      { type: "text", text: `Picture 1 ("shop\\" front.jpg"), uploaded to this store by the merchant: ${mine}` },
      { type: "file", mediaType: "image/jpeg", url: `data:image/jpeg;base64,${Buffer.from("jpeg").toString("base64")}` },
    ]);
    // What is stored is the message as sent.
    expect(history[2].parts[0]).toMatchObject({ url: mine });
  });

  it("say so when one could not be opened", async () => {
    const [out] = await withAttachmentsForModel([user("m1", [file(mine)])], owner, true, async () => null);
    expect(out.parts).toEqual([{ type: "text", text: expect.stringContaining("could not be opened") }]);
  });

  it("are limited in number and kind by the message's own check", () => {
    const send = (parts: unknown[]) => chatTurnSchema.safeParse({ message: { id: "m1", role: "user", parts } }).success;
    expect(send([file(mine)])).toBe(true);
    expect(send(Array.from({ length: MAX_CHAT_PICTURES }, () => file(mine)))).toBe(true);
    expect(send(Array.from({ length: MAX_CHAT_PICTURES + 1 }, () => file(mine)))).toBe(false);
    // A document goes by the id it was given here, never by an address.
    expect(send([{ ...file(mine), mediaType: "application/pdf" }])).toBe(false);
    expect(send([{ type: "tool-view_page", state: "output-available" }])).toBe(false);
  });
});
