import { beforeEach, expect, it, vi } from "vitest";
import { ApiClientError } from "./types";

const post = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiPost: (...args: unknown[]) => post(...args), apiFetch: vi.fn() }));
const { commitImport, importBatches } = await import("./import");

const item = (n: number, photos = 1) => ({
  tempId: `imp_${n}`, name: `Item ${n}`, priceCents: 100, images: Array.from({ length: photos }, (_, i) => `https://old.test/${n}-${i}.png`),
});
const body = (count: number) => ({
  items: Array.from({ length: count }, (_, i) => item(i)),
  categories: [{ tempId: "cat_1", name: "Mugs" }],
  allocations: [{ tempId: "cat_1", siteId: 1 }, ...Array.from({ length: count }, (_, i) => ({ tempId: `imp_${i}`, siteId: 1, categoryTempId: "cat_1" }))],
});
const answer = (sent: ReturnType<typeof body>) => ({
  createdProducts: sent.items.map((i) => ({ name: i.name })), createdCategories: [], failed: [],
  photos: { copied: sent.items.length - 1, notCopied: [{ tempId: sent.items[0].tempId, productId: Number(sent.items[0].tempId.slice(4)), productName: sent.items[0].name, url: "u", reason: "it is larger than 5 MB" }] },
  extraVariants: [{ tempId: sent.items[0].tempId, count: 2 }], warnings: [],
});

beforeEach(() => {
  post.mockReset();
});

it("splits by products and by photos, keeping a photo-heavy product whole", () => {
  expect(importBatches(Array.from({ length: 45 }, (_, i) => item(i))).map((b) => b.length)).toEqual([20, 20, 5]);
  expect(importBatches([item(1, 20), item(2, 20), item(3, 20), item(4, 20)]).map((b) => b.length)).toEqual([3, 1]);
});

it("adds the batches up into one result with one warning of each kind", async () => {
  post.mockImplementation(async (_url, sent) => answer(sent));
  const seen: number[] = [];
  const got = await commitImport(body(45), { onProgress: (n) => seen.push(n) });

  expect(post).toHaveBeenCalledTimes(3);
  expect(got.createdProducts).toHaveLength(45);
  expect(got.photos.copied).toBe(42);
  expect(seen).toEqual([20, 40, 45]);
  expect(got.warnings.map((w) => w.code)).toEqual(["EXTRA_VARIANTS", "PHOTOS_NOT_COPIED"]);
  expect(got.warnings[0].message).toMatch(/^6 option/);
  expect(got.warnings[1].message).toMatch(/^3 photos .*Item 0, Item 20, Item 40\.$/);
  // A category is allocated once, and named to every batch that may need it.
  const sent = post.mock.calls.map((c) => c[1]);
  expect(sent.map((s) => s.allocations.filter((a: { tempId: string }) => a.tempId === "cat_1").length)).toEqual([1, 0, 0]);
  expect(sent.every((s) => s.categories.length === 1)).toBe(true);
});

it("keeps what landed when a later batch fails, and throws only when nothing did", async () => {
  post.mockImplementationOnce(async (_url, sent) => answer(sent)).mockRejectedValueOnce(new ApiClientError(402, "TRIAL_ENDED", "Your free month has ended."));
  const got = await commitImport(body(45));
  expect(got.createdProducts).toHaveLength(20);
  expect(got.failed).toHaveLength(25);
  expect(got.failed[0].reason).toMatch(/Item 20 may not have been imported: Your free month has ended\. Run the import again/);
  expect(post).toHaveBeenCalledTimes(2);

  post.mockReset().mockRejectedValueOnce(new ApiClientError(403, "FORBIDDEN", "No."));
  await expect(commitImport(body(3))).rejects.toThrow("No.");
});
