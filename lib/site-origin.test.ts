import { readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

afterEach(() => vi.unstubAllEnvs());

/** The public pages, read from the folders, so one added later cannot be left out of the sitemap. */
const pages = readdirSync(join(process.cwd(), "app/(platform)/(marketing)"), { recursive: true, encoding: "utf8" })
  .map((file) => `/${file.split(sep).join("/")}`)
  .filter((file) => file.endsWith("/page.tsx"))
  .map((file) => file.slice(0, -"/page.tsx".length) || "/");

it("lists every public page of Markii's site once, and nothing else", () => {
  vi.stubEnv("ROOT_DOMAIN", "markii.shop");
  expect(pages.length).toBeGreaterThan(5);
  expect(sitemap().map(({ url }) => url).sort()).toEqual(pages.map((path) => `https://markii.shop${path}`).sort());
});

it("points crawlers at the sitemap, and blocks no page that is in it", () => {
  vi.stubEnv("ROOT_DOMAIN", "markii.shop");
  const { rules, sitemap: at } = robots();
  expect(at).toBe("https://markii.shop/sitemap.xml");
  const blocked = [rules].flat()[0].disallow as string[];
  expect(pages.filter((path) => blocked.some((b) => path.startsWith(b)))).toEqual([]);
});
