import type { Metadata } from "next";
import type { ReactNode } from "react";
import { answerLanguage, isLanguageParam, OWN_LANGUAGE } from "../../lib/language";
import { getStore, siteUrl } from "../../lib/markii";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  const store = isLanguageParam(lang) ? await getStore(lang) : null;
  const base = siteUrl();
  return {
    title: store?.store.name ?? "Store",
    ...(base ? { metadataBase: new URL(base) } : {}),
  };
}

/**
 * The root layout, inside `[lang]` so `<html lang>` is the page's language —
 * what screen readers pronounce by and what browsers decide to offer
 * translation from. The store's answer says which language it is in.
 */
export default async function RootLayout({ children, params }: Props & { children: ReactNode }) {
  const { lang } = await params;
  const store = isLanguageParam(lang) ? await getStore(lang).catch(() => null) : null;
  const htmlLang = store ? answerLanguage(store.store) : lang === OWN_LANGUAGE || !isLanguageParam(lang) ? "en" : lang;
  return (
    <html lang={htmlLang}>
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
