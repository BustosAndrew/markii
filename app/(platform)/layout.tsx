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
    "Build an online store that shoppers and AI agents can both browse and buy from, and get paid through Stripe.",
};

export const viewport: Viewport = rootViewport;

export default function PlatformLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <RootHtml lang="en" themed>{children}</RootHtml>;
}
