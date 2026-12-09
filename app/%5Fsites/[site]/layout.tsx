import type { Viewport } from "next";
import { storefrontHtmlLang } from "@/lib/i18n/html-lang";
import { RootHtml, rootViewport } from "../../root-html";

/**
 * A storefront's root layout (D55) — here so `<html lang>` is the language the
 * page is in: the `/{code}/` language when the store offers it, otherwise the
 * store's own. Screen readers pick their voice from it, browsers decide
 * whether to offer translation, and search engines read it beside `hreflang`.
 *
 * It renders what the platform's root layout renders (`RootHtml`), so moving
 * storefronts under their own root changed nothing a shopper sees. Every page
 * still sets its own title and description; nothing is inherited from the
 * platform's metadata any more, which is right — that described Markii.
 */
export const viewport: Viewport = rootViewport;

export default async function StorefrontLayout({
  children,
  params,
}: Readonly<{ children: React.ReactNode; params: Promise<{ site: string }> }>) {
  const { site } = await params;
  return <RootHtml lang={await storefrontHtmlLang(site)}>{children}</RootHtml>;
}
