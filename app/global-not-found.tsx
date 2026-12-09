import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { RootHtml, rootViewport } from "./root-html";

/**
 * The 404 for a URL no route matches (D55). Needed because there is no single
 * root layout any more — the platform and storefronts each have their own — so
 * Next has none to compose a 404 from. Storefront paths never land here: the
 * storefront's `[...path]` catch-all answers every path under a store.
 */
export const metadata: Metadata = {
  title: "Page not found — Markii",
};

export const viewport: Viewport = rootViewport;

export default function GlobalNotFound() {
  return (
    <RootHtml lang="en">
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="text-2xl font-semibold">Page not found</h1>
        <p className="text-muted-foreground">There is nothing at this address.</p>
        <Link href="/" className="underline">
          Back to Markii
        </Link>
      </main>
    </RootHtml>
  );
}
