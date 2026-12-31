import type { MetadataRoute } from "next";
import { legalPages } from "@/components/marketing/legal-page";
import { storeTypes } from "@/components/marketing/store-types";
import { siteOrigin } from "@/lib/site-origin";

/** Every public page of Markii's own site. `sitemap.test.ts` fails for one that is missing. */
const paths = [
  "/",
  "/overview",
  "/features",
  "/pricing",
  ...storeTypes.map(({ href }) => href),
  "/contact",
  ...legalPages.map(({ href }) => href),
];

/**
 * `/sitemap.xml` for Markii's own site only. A store's is `store-map.xml` under
 * `app/%5Fsites`: `proxy.ts` sends every store hostname there before this is reached.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return paths.map((path) => ({ url: new URL(path, siteOrigin()).href }));
}
