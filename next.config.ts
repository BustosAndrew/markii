import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    /**
     * There is no single root layout — the platform and each storefront have
     * their own, so a storefront's `<html lang>` can be its language (D55) —
     * and so no layout for Next to compose a 404 from. `app/global-not-found.tsx`
     * answers URLs no route matches.
     */
    globalNotFound: true,
  },
  turbopack: {
    root: path.join(__dirname),
  },
  /**
   * The Next.js export (D53) reads the renderer and the app scaffold from disk
   * at request time to zip them, which file tracing cannot see — without this
   * the deployed route has nothing to export.
   */
  outputFileTracingIncludes: {
    "/api/builder/sites/*/next-export": ["./packages/renderer/**/*"],
  },
};

export default nextConfig;
