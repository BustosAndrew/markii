import type { Metadata, Viewport } from "next";
import { RootHtml, rootViewport } from "../root-html";

/**
 * The root layout of Markii's own pages — marketing, sign-in, the dashboard
 * and the operator area. One root layout for all four, so moving between them
 * stays a client navigation; only a storefront has a root layout of its own
 * (`app/%5Fsites/[site]/layout.tsx`), for its `<html lang>`.
 */
export const metadata: Metadata = {
  title: "Markii — Storefronts for AI buyers",
  description:
    "Spin up machine-readable storefronts that AI agents can crawl, understand, and buy from — settled in USDC over x402.",
};

export const viewport: Viewport = rootViewport;

export default function PlatformLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <RootHtml lang="en" themed>{children}</RootHtml>;
}
