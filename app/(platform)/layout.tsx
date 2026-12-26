import type { Metadata, Viewport } from "next";
import { RootHtml, rootViewport } from "../root-html";

/**
 * The root layout of Markii's own pages — marketing, sign-in, the dashboard
 * and the operator area. One root layout for all four, so moving between them
 * stays a client navigation; only a storefront has a root layout of its own
 * (`app/%5Fsites/[site]/layout.tsx`), for its `<html lang>`.
 */
const domain = process.env.ROOT_DOMAIN;

export const metadata: Metadata = {
  /** Link previews need full addresses. Unset, Next uses the deployment's own. */
  ...(domain && domain !== "localhost" ? { metadataBase: new URL(`https://${domain}`) } : {}),
  title: "Markii — Storefronts for AI buyers",
  description:
    "Build an online store that shoppers and AI agents can both browse and buy from, and get paid through Stripe.",
  /** What a shared link shows, with `opengraph-image.png` beside this file; each page's own title and description fill the rest. */
  openGraph: { type: "website", siteName: "Markii", locale: "en_US" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = rootViewport;

export default function PlatformLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <RootHtml lang="en" themed>{children}</RootHtml>;
}
