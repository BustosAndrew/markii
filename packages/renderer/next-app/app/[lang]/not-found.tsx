import type { Metadata } from "next";
import { headers } from "next/headers";
import { answerLanguage, isLanguageParam, labelsOf } from "../../lib/language";
import { getStore, siteBase } from "../../lib/markii";

export const metadata: Metadata = { robots: { index: false } };

/**
 * A page that is not there, in the page's language — as Markii's storefront
 * shows it: plain, with a way back to the store's home in that language.
 */
export default async function NotFound() {
  // Set by `proxy.ts` alone — a 404 has no route parameter to read.
  const lang = (await headers()).get("x-store-language") ?? "";
  const store = isLanguageParam(lang) ? await getStore(lang).catch(() => null) : null;
  const labels = labelsOf(store?.store ?? {});
  return (
    <main className="sf-not-found" lang={store ? answerLanguage(store.store) : undefined} style={{ maxWidth: "36rem", margin: "4rem auto", padding: "0 1.5rem" }}>
      <h1>{labels.store.notFound}</h1>
      <p>{labels.store.notFoundLead}</p>
      {store ? (
        <p>
          <a href={`${siteBase(lang)}/`}>{labels.forms.backToStore}</a>
        </p>
      ) : null}
    </main>
  );
}
