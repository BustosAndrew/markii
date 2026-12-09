import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { site as siteParam } from "next/root-params";
import { db, sites } from "@/lib/db";
import { storefrontHtmlLang } from "@/lib/i18n/html-lang";
import { storefrontUrl } from "@/lib/queries";
import { labelsFor } from "@markii/renderer/i18n";

/**
 * A storefront's 404 (D55), in the page's language — what `notFound()` and
 * `redirectOrNotFound` show when no redirect applies. Plain and minimal like
 * the paused page: no header or footer, because a 404 can come from a store
 * that does not exist, and drawing one store's chrome there would be wrong.
 */
export const metadata: Metadata = { robots: { index: false } };

export default async function StorefrontNotFound() {
  const slug = await siteParam();
  const lang = await storefrontHtmlLang(slug);
  const labels = labelsFor(lang);
  const [site] = await db
    .select({ slug: sites.slug, customDomain: sites.customDomain, domainStatus: sites.domainStatus, defaultLanguage: sites.defaultLanguage })
    .from(sites)
    .where(eq(sites.slug, slug))
    .limit(1)
    .catch(() => []);
  const home = site ? `${storefrontUrl(site)}${lang !== site.defaultLanguage ? `/${lang}` : ""}` : null;

  return (
    <main className="sf-not-found" style={{ maxWidth: "36rem", margin: "4rem auto", padding: "0 1.5rem" }}>
      <title>{labels.store.notFound}</title>
      <h1>{labels.store.notFound}</h1>
      <p>{labels.store.notFoundLead}</p>
      {home ? (
        <p>
          <a href={home}>{labels.forms.backToStore}</a>
        </p>
      ) : null}
    </main>
  );
}
