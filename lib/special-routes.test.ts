import { readdirSync } from "node:fs";
import { isStaticMetadataFile } from "next/dist/lib/metadata/is-metadata-route";
import { expect, it } from "vitest";

/**
 * Next decides by name that some routes are fixed files: a path that ends in
 * `/sitemap.xml`, `/icon.png` and the like. Under a `[param]` one is built once, for no
 * store, and on Vercel every real address misses it. Every store's sitemap answered
 * 500 that way, and `next start` serves it correctly, so no other test can see it.
 *
 * It asks Next's own function, so a Next update that claims another name fails here.
 */
const APPS = ["app", "packages/renderer/next-app/app"];

it("has no route that Next takes for a fixed file", () => {
  const routes = APPS.flatMap((app) =>
    readdirSync(app, { recursive: true, encoding: "utf8" })
      .map((f) => `/${f.replaceAll("\\", "/")}`)
      .filter((f) => /\/route\.tsx?$/.test(f))
      .map((f) => f.replace(/\/route\.tsx?$/, "")),
  );
  expect(routes).toContain("/%5Fsites/[site]/store-map.xml");
  expect(routes).toContain("/[lang]/store-map.xml");
  expect(routes.filter((r) => isStaticMetadataFile(r))).toEqual([]);
  // The check itself still works: this is the name that broke.
  expect(isStaticMetadataFile("/%5Fsites/[site]/sitemap.xml")).toBe(true);
});
