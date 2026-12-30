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
    /**
     * The browser the brand agent looks at its draft with (D170). It opens files by path,
     * which tracing cannot see: without all of these `view_page` fails, and only once deployed.
     */
    "/api/agents/*/chat": ["./node_modules/@sparticuz/chromium/bin/**/*", "./node_modules/playwright-core/**/*"],
  },
};

export default nextConfig;
