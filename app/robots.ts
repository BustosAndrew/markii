import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/site-origin";

/**
 * `/robots.txt` for Markii's own site only; a store hostname never reaches it.
 * `/_sites/` is stores by path, which search engines should find at their own addresses.
 * This keeps crawlers from wasting visits. It protects nothing: sign-in does that.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/dashboard", "/admin", "/api/", "/_sites/", "/preview/"] },
    sitemap: new URL("/sitemap.xml", siteOrigin()).href,
  };
}
