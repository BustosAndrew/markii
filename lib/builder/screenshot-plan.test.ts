import { describe, expect, it } from "vitest";
import { COLUMN_GAP, MAX_PICTURE_TOKENS, pageInPreview, pictureTokens, planBlock, planPage, type Device } from "./screenshot-plan";

describe("cutting a page into pictures", () => {
  it.each<Device>(["desktop", "phone"])("covers a %s page exactly once, whatever its height", (device) => {
    for (const height of [1, 600, 3_199, 3_200, 3_201, 5_040, 5_041, 23_456]) {
      const { parts } = planPage(device, height, 1);
      let next = 0;
      for (let part = 1; part <= parts; part++) {
        const plan = planPage(device, height, part);
        expect(plan.from).toBe(next);
        for (const clip of plan.clips) {
          expect(clip.y).toBe(next);
          expect(clip.height).toBeGreaterThan(0);
          next += clip.height;
        }
        expect(plan.to).toBe(next);
      }
      expect(next).toBe(height);
    }
  });

  it("keeps every picture within what one may cost, and within what the model reads unshrunk", () => {
    for (const device of ["desktop", "phone"] as const) {
      const plan = planPage(device, 100_000, 1);
      expect(pictureTokens(plan.width, plan.height)).toBeLessThanOrEqual(MAX_PICTURE_TOKENS);
      expect(Math.max(plan.width, plan.height)).toBeLessThanOrEqual(2_576);
    }
    for (const box of [{ width: 1280, height: 20_000 }, { width: 1280, height: 900 }, { width: 390, height: 9_000 }]) {
      const size = planBlock(box);
      expect(pictureTokens(size.width, size.height)).toBeLessThanOrEqual(MAX_PICTURE_TOKENS);
    }
  });

  it("puts stretches of a phone page side by side", () => {
    const plan = planPage("phone", 4_000, 1);
    expect(plan.clips).toHaveLength(3);
    expect(plan.width).toBe(390 * 3 + COLUMN_GAP * 2);
  });

  it("answers a part past the end with the last one, and never enlarges a block", () => {
    expect(planPage("desktop", 4_000, 9)).toMatchObject({ part: 2, parts: 2, to: 4_000 });
    expect(planPage("desktop", 4_000, 0).part).toBe(1);
    expect(planBlock({ width: 200, height: 50 })).toEqual({ width: 200, height: 50 });
  });
});

describe("a page inside the preview", () => {
  const base = "https://preview.markii.shop/t/token/milo";

  it("is built on the preview's own address", () => {
    expect(pageInPreview(base, "/")).toBe(base);
    expect(pageInPreview(base, "/pages/about")).toBe(`${base}/pages/about`);
  });

  it("never leaves it", () => {
    for (const path of ["//evil.test", "https://evil.test", "/../other", "/%2e%2e/%2e%2e/api", "/a/../../../x", "/\\evil.test", "/x?y=1", "/x#y", "pages", ""]) {
      expect(pageInPreview(base, path), path).toBeNull();
    }
  });
});
